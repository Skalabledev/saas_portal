// "Forgot your password?" for the portal: a link by email, good for an hour,
// that lets the holder choose a new password. Dependency-free like the rest of
// lib/auth.ts -- a random token and a hash are all the cryptography there is.
//
// The security-relevant decisions, in one place:
//
//   - The email address on the row is the whole access control. Whoever reads
//     that mailbox can take the account, which is also true of "Sign in with
//     Google" and of every other recovery flow on earth. An account with no
//     email has no recovery path except an administrator, on purpose.
//   - The break-glass admin (AUTH_USERNAME / AUTH_PASSWORD_HASH) is not
//     recoverable this way. Its password lives in the environment, not the
//     database, and the point of the account is to work when the database
//     does not; a flow that rewrote it would have to write to the env file.
//   - The token is 32 random bytes; only its SHA-256 is stored, so a database
//     read (or a backup) does not contain a working link. SHA-256 rather than
//     scrypt because the input is already 256 bits of entropy -- there is
//     nothing for a slow hash to protect against.
//   - The request form never says whether an account matched. The outcome is
//     the same page either way, and the email goes out after the response, so
//     neither the wording nor the timing distinguishes "sent" from "no such
//     user". See lib/auth-actions.ts requestPasswordReset.
//   - One outstanding token per user, single use: a new request replaces the
//     old token, and a successful reset clears it.
//   - A completed reset does NOT sign out existing sessions. The cookie is
//     stateless (see lib/auth.ts), so there is nothing to revoke; the same is
//     true of an admin reset in /users. The page says so.

import { createHash, randomBytes } from "crypto";

import { db } from "@/lib/prisma";
import { hashPassword } from "@/lib/auth";
import { mailEnabled } from "@/lib/mail";
import { envAdminUsername, normalizeEmail, normalizeUsername } from "@/lib/users";

export const RESET_TOKEN_TTL_SECONDS = 60 * 60; // 1 hour

/** The one path a recovery link ever points to. */
export const RESET_PATH = "/reset-password";

// --- the token ----------------------------------------------------------------

const b64url = (b: Buffer) => b.toString("base64url");

export function newResetToken(): string {
  return b64url(randomBytes(32));
}

export function hashResetToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// 32 bytes in base64url is exactly 43 characters. Anything else cannot be one
// of ours, so it is refused before it costs a database round trip -- and so
// that a stray value cannot become a unique-index lookup of arbitrary length.
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export function looksLikeResetToken(token: string): boolean {
  return TOKEN_RE.test(token);
}

/**
 * The absolute link that goes in the email. APP_BASE_URL rather than the
 * request's origin, for the reason lib/google-auth.ts gives: behind nginx the
 * scheme is only a header, and the browser has to be able to open this.
 * Null when there is no base to build on -- recovery is off in that case.
 */
export function resetLink(token: string, base = process.env.APP_BASE_URL): string | null {
  const origin = base?.trim();
  if (!origin) return null;
  try {
    const url = new URL(RESET_PATH, origin);
    url.searchParams.set("token", token);
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Whether the recovery flow can be offered at all: there has to be a mailbox
 * to send from and a base URL to build the link on. Off means the login page
 * shows no "Forgot your password?" and the request form refuses, the same way
 * "Sign in with Google" behaves without its client.
 */
export function passwordRecoveryEnabled(): boolean {
  return mailEnabled() && resetLink("x") !== null;
}

// --- the email ----------------------------------------------------------------

export function resetEmail(input: {
  username: string;
  link: string;
}): { subject: string; text: string } {
  const minutes = Math.round(RESET_TOKEN_TTL_SECONDS / 60);
  return {
    subject: "Reset your Skalable Portal password",
    text: [
      `Someone asked to reset the password for "${input.username}" on the Skalable Portal.`,
      "",
      "If that was you, open this link and choose a new password:",
      "",
      `  ${input.link}`,
      "",
      `The link works once, for ${minutes} minutes.`,
      "",
      "If you did not ask for this, ignore this email: nothing changes until the link is used, and the password you have still works.",
    ].join("\n"),
  };
}

// --- the database side --------------------------------------------------------

/**
 * Who the request form names: a username or an email address, normalised
 * the way the two columns are stored. Both are lowercased, so one rule covers
 * both; the "@" decides which column is looked up.
 */
export function recoveryLookup(
  raw: string,
): { username: string } | { email: string } | null {
  const value = raw.trim();
  if (!value || value.length > 254) return null;
  return value.includes("@")
    ? { email: normalizeEmail(value) }
    : { username: normalizeUsername(value) };
}

/**
 * Mints a token for the account the identifier names, if there is one, it is
 * active, and it has an email to send to. Returns what the email needs, or
 * null -- and the caller must behave identically in both cases.
 */
export async function beginPasswordReset(
  rawIdentifier: string,
): Promise<{ username: string; email: string; token: string } | null> {
  const where = recoveryLookup(rawIdentifier);
  if (!where) return null;

  // The break-glass admin has no row, so a lookup by its username would find
  // nothing anyway; a lookup by AUTH_EMAIL likewise. Spelled out rather than
  // relied on, so that a future "admin gets a row too" does not quietly make
  // the env account recoverable by mail.
  if ("username" in where && where.username === envAdminUsername()) return null;

  const user = await db().user.findUnique({ where });
  if (!user || !user.isActive || !user.email) return null;

  const token = newResetToken();
  await db().user.update({
    where: { id: user.id },
    data: {
      resetTokenHash: hashResetToken(token),
      resetTokenExpiresAt: new Date(Date.now() + RESET_TOKEN_TTL_SECONDS * 1000),
    },
  });

  return { username: user.username, email: user.email, token };
}

/**
 * The account a token currently unlocks, or null if the token is unknown,
 * expired, or belongs to an account that has since been disabled.
 */
export async function lookupPasswordReset(
  token: string,
): Promise<{ id: string; username: string } | null> {
  if (!looksLikeResetToken(token)) return null;

  const user = await db().user.findUnique({
    where: { resetTokenHash: hashResetToken(token) },
    select: { id: true, username: true, isActive: true, resetTokenExpiresAt: true },
  });
  if (!user || !user.isActive) return null;
  if (!user.resetTokenExpiresAt || user.resetTokenExpiresAt.getTime() < Date.now()) {
    return null;
  }
  return { id: user.id, username: user.username };
}

/**
 * Sets the new password and burns the token, in one statement keyed on the
 * token's hash so two submissions of the same link cannot both succeed:
 * whichever lands second finds no row to update. Returns whether one did.
 */
export async function completePasswordReset(
  token: string,
  password: string,
): Promise<boolean> {
  const target = await lookupPasswordReset(token);
  if (!target) return false;

  const { count } = await db().user.updateMany({
    where: { id: target.id, resetTokenHash: hashResetToken(token) },
    data: {
      passwordHash: hashPassword(password),
      resetTokenHash: null,
      resetTokenExpiresAt: null,
    },
  });
  return count === 1;
}
