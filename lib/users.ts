import { randomBytes } from "crypto";

import { db } from "@/lib/prisma";
import { hashPassword, verifyPassword } from "@/lib/auth";
import { getTools } from "@/lib/tools";

// Who a request is acting as. Deliberately not the Prisma row: the env
// break-glass admin has no row, and everything downstream should be able to
// treat the two identically.
export type Principal = {
  username: string;
  isAdmin: boolean;
  /** Resolved tool ids. Admins get the whole catalogue. */
  tools: string[];
  /** Where the credentials came from. Surfaced in the UI, never in a token. */
  source: "env" | "db";
};

export type UserRecord = {
  id: string;
  username: string;
  displayName: string | null;
  /** The Google account that may sign in as this user, and where a password
   *  recovery link goes. Null means password only, and no recovery by mail. */
  email: string | null;
  isAdmin: boolean;
  isActive: boolean;
  tools: string[];
  createdAt: Date;
  lastLoginAt: Date | null;
};

/**
 * Postgres compares text case-sensitively, so "Hugo" and "hugo" would be two
 * accounts. Normalising on the way in keeps that from ever happening, and keeps
 * the rule next to the code that applies it rather than in a citext column.
 */
export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

const USERNAME_RE = /^[a-z0-9](?:[a-z0-9._-]{1,30}[a-z0-9])$/;

export function usernameProblem(raw: string): string | null {
  const name = normalizeUsername(raw);
  if (name.length < 3) return "Username must be at least 3 characters.";
  if (name.length > 32) return "Username must be at most 32 characters.";
  if (!USERNAME_RE.test(name)) {
    return "Use letters, digits, dot, dash or underscore; start and end with a letter or digit.";
  }
  return null;
}

/** Same rule as usernames, for the same reason: one account per address. */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

// Deliberately loose. This is not validating what Google will accept -- Google
// already did -- only refusing values that cannot be an address at all, so a
// typo like "hugo@" does not sit on a row forever matching nothing.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Null when acceptable. An empty value is acceptable: it means password only. */
export function emailProblem(raw: string): string | null {
  const email = normalizeEmail(raw);
  if (!email) return null;
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    return "That does not look like an email address.";
  }
  return null;
}

/**
 * What a sign-in or recovery form names: an email address or a username,
 * normalised the way the two columns are stored. Both are lowercased, so one
 * rule covers both; the "@" decides which column is looked up. The login form
 * asks for the email, but a username still works -- the break-glass admin has
 * only a username, and so does any account created without an address.
 */
export function identifierLookup(
  raw: string,
): { username: string } | { email: string } | null {
  const value = raw.trim();
  if (!value || value.length > 254) return null;
  return value.includes("@")
    ? { email: normalizeEmail(value) }
    : { username: normalizeUsername(value) };
}

const MIN_PASSWORD = 12;

export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD) {
    return `Password must be at least ${MIN_PASSWORD} characters.`;
  }
  return null;
}

/** A password nobody has to invent, and nobody will reuse. */
export function generatePassword(): string {
  return randomBytes(15).toString("base64url");
}

/** Every tool id the catalogue currently knows, live or not. */
export function allToolIds(): string[] {
  return getTools().map((tool) => tool.id);
}

/** Drops ids that are not in the catalogue, so a retired tool cannot linger. */
export function sanitizeTools(tools: string[]): string[] {
  const known = new Set(allToolIds());
  return [...new Set(tools)].filter((id) => known.has(id)).sort();
}

// --- the break-glass admin ---------------------------------------------------
// AUTH_USERNAME / AUTH_PASSWORD_HASH keep working as a superuser with every
// tool. It needs no database, which is the point: an empty user table, a
// demoted last admin, or Postgres being down cannot lock you out of your own
// estate. It is never listed as a row and cannot be edited from the UI.

function envAdmin(): {
  username: string;
  hash: string;
  email: string | null;
} | null {
  const username = process.env.AUTH_USERNAME;
  const hash = process.env.AUTH_PASSWORD_HASH;
  if (!username || !hash) return null;
  // AUTH_EMAIL lets the break-glass admin sign in with Google too, since it has
  // no row to carry an email. Optional; unset means password only.
  const email = process.env.AUTH_EMAIL?.trim();
  return {
    username: normalizeUsername(username),
    hash,
    email: email ? normalizeEmail(email) : null,
  };
}

export function envAdminUsername(): string | null {
  return envAdmin()?.username ?? null;
}

// --- authentication ----------------------------------------------------------

/**
 * Verifies credentials and returns who they belong to, or null. The first
 * argument is whatever the form was given: an email address or a username,
 * see identifierLookup.
 *
 * The break-glass admin is checked first and without touching the database, so
 * it still works when Postgres does not. It answers to AUTH_USERNAME and, when
 * set, to AUTH_EMAIL -- the same address it uses for Google sign-in.
 */
export async function authenticate(
  rawIdentifier: string,
  password: string,
): Promise<Principal | null> {
  const where = identifierLookup(rawIdentifier);
  if (!where) {
    // Nothing to look up, but spend the hash anyway so a blank form costs
    // the same as a wrong password.
    verifyPassword(password, DUMMY_HASH);
    return null;
  }

  const env = envAdmin();
  const isEnvAdmin =
    env &&
    ("username" in where
      ? env.username === where.username
      : env.email !== null && env.email === where.email);
  if (env && isEnvAdmin) {
    return verifyPassword(password, env.hash)
      ? { username: env.username, isAdmin: true, tools: allToolIds(), source: "env" }
      : null;
  }

  const user = await db().user.findUnique({ where });
  // Verify a hash even when there is no such user, so "no account" and "wrong
  // password" cost the same. scryptSync is the expensive part, and skipping it
  // is exactly what makes username enumeration possible.
  const hash = user?.passwordHash ?? DUMMY_HASH;
  const ok = verifyPassword(password, hash);

  if (!user || !ok || !user.isActive) return null;

  await db()
    .user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
    // A failed bookkeeping write must not fail the login.
    .catch(() => undefined);

  return principalFor(user);
}

/**
 * Who a verified Google email belongs to, or null.
 *
 * The caller has already established that Google vouches for the address (see
 * lib/google-auth.ts validateIdToken); this only answers "and is that one of
 * ours?". There is no password to check and nothing to time-pad: the outcome
 * is a redirect either way, and an attacker would need the Google account
 * itself before knowing which addresses are on file bought them anything.
 *
 * The break-glass admin is matched first and without the database, for the
 * same reason authenticate() does it.
 */
export async function authenticateGoogle(
  rawEmail: string,
): Promise<Principal | null> {
  const email = normalizeEmail(rawEmail);
  if (!email) return null;

  const env = envAdmin();
  if (env?.email && env.email === email) {
    return {
      username: env.username,
      isAdmin: true,
      tools: allToolIds(),
      source: "env",
    };
  }

  const user = await db().user.findUnique({ where: { email } });
  if (!user || !user.isActive) return null;

  await db()
    .user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
    .catch(() => undefined);

  return principalFor(user);
}

// A real scrypt hash of a value nobody knows, used only to spend the same time
// on a missing user as on a real one.
const DUMMY_HASH = hashPassword(randomBytes(32).toString("hex"));

function principalFor(user: {
  username: string;
  isAdmin: boolean;
  tools: string[];
}): Principal {
  return {
    username: user.username,
    isAdmin: user.isAdmin,
    tools: user.isAdmin ? allToolIds() : sanitizeTools(user.tools),
    source: "db",
  };
}

/**
 * Re-reads a signed-in user from the database, so a deactivation or a changed
 * grant takes effect on the portal's next request rather than when the cookie
 * expires. Returns null if the account is gone or disabled.
 *
 * The tools cannot do this -- they have no database access -- so their view of
 * a user's grants is whatever the token said. See README, "Revoking access".
 */
export async function currentPrincipal(
  username: string,
): Promise<Principal | null> {
  const name = normalizeUsername(username);

  const env = envAdmin();
  if (env && env.username === name) {
    return { username: name, isAdmin: true, tools: allToolIds(), source: "env" };
  }

  const user = await db().user.findUnique({ where: { username: name } });
  if (!user || !user.isActive) return null;
  return principalFor(user);
}

// --- management --------------------------------------------------------------

export async function listUsers(): Promise<UserRecord[]> {
  return db().user.findMany({
    orderBy: [{ isActive: "desc" }, { username: "asc" }],
    select: {
      id: true,
      username: true,
      displayName: true,
      email: true,
      isAdmin: true,
      isActive: true,
      tools: true,
      createdAt: true,
      lastLoginAt: true,
    },
  });
}

/** Whether another account already owns this Google email. */
export async function emailTaken(
  rawEmail: string,
  exceptId?: string,
): Promise<boolean> {
  const email = normalizeEmail(rawEmail);
  if (!email) return false;
  if (envAdmin()?.email === email) return true;
  const existing = await db().user.findUnique({ where: { email } });
  return existing !== null && existing.id !== exceptId;
}

export async function usernameTaken(rawUsername: string): Promise<boolean> {
  const username = normalizeUsername(rawUsername);
  if (envAdminUsername() === username) return true;
  const existing = await db().user.findUnique({ where: { username } });
  return existing !== null;
}

export async function createUser(input: {
  username: string;
  displayName?: string | null;
  email?: string | null;
  password: string;
  isAdmin: boolean;
  tools: string[];
}): Promise<UserRecord> {
  return db().user.create({
    data: {
      username: normalizeUsername(input.username),
      displayName: input.displayName?.trim() || null,
      email: input.email ? normalizeEmail(input.email) || null : null,
      passwordHash: hashPassword(input.password),
      isAdmin: input.isAdmin,
      tools: sanitizeTools(input.tools),
    },
    select: {
      id: true,
      username: true,
      displayName: true,
      email: true,
      isAdmin: true,
      isActive: true,
      tools: true,
      createdAt: true,
      lastLoginAt: true,
    },
  });
}

export async function updateUser(
  id: string,
  data: {
    displayName?: string | null;
    email?: string | null;
    isAdmin?: boolean;
    isActive?: boolean;
    tools?: string[];
  },
): Promise<void> {
  await db().user.update({
    where: { id },
    data: {
      ...(data.displayName !== undefined
        ? { displayName: data.displayName?.trim() || null }
        : {}),
      ...(data.email !== undefined
        ? { email: data.email ? normalizeEmail(data.email) || null : null }
        : {}),
      ...(data.isAdmin !== undefined ? { isAdmin: data.isAdmin } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      ...(data.tools !== undefined ? { tools: sanitizeTools(data.tools) } : {}),
    },
  });
}

export async function setPassword(id: string, password: string): Promise<void> {
  await db().user.update({
    where: { id },
    data: { passwordHash: hashPassword(password) },
  });
}

export async function deleteUser(id: string): Promise<void> {
  await db().user.delete({ where: { id } });
}

export async function getUser(id: string): Promise<UserRecord | null> {
  return db().user.findUnique({
    where: { id },
    select: {
      id: true,
      username: true,
      displayName: true,
      email: true,
      isAdmin: true,
      isActive: true,
      tools: true,
      createdAt: true,
      lastLoginAt: true,
    },
  });
}

/**
 * How many admins would remain if this user stopped being one. The env
 * break-glass admin is not counted: it is a recovery path, not a seat, and
 * counting it would let the UI cheerfully remove the last real administrator.
 */
export async function otherAdminCount(excludeId: string): Promise<number> {
  return db().user.count({
    where: { isAdmin: true, isActive: true, id: { not: excludeId } },
  });
}
