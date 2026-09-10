// Session and password primitives for the portal. Deliberately dependency-free:
// Proxy runs on the Node.js runtime in Next 16, so node:crypto is available
// everywhere this is imported (proxy.ts, server actions, server components).
//
// This is the same scheme as the Communication app's lib/auth.ts, on purpose --
// see the note on SESSION_COOKIE below. Keep the token format identical across
// the tools: the moment it drifts, a shared session stops being a small change.
// Single operator, one username, one password, a stateless signed cookie. If
// this ever grows to real multi-user auth, move to a session table and an auth
// library rather than extending this.

import {
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "crypto";

// Named for the whole estate, not for this app, and deliberately NOT
// `comm_session`: the portal and the tools it launches are separate origins
// today, each with its own login. Setting SESSION_COOKIE_DOMAIN=.skalable.fr
// makes this cookie visible to every *.skalable.fr tool, which is the one piece
// a tool needs in order to accept a portal session instead of prompting again.
// See README.md, "Sharing the session".
export const SESSION_COOKIE = "skalable_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

function secret(): string {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) {
    throw new Error(
      "AUTH_SECRET is missing or too short (need >= 32 chars). " +
        "Generate one with: openssl rand -base64 32",
    );
  }
  return s;
}

const b64url = (b: Buffer) => b.toString("base64url");

function sign(data: string): string {
  return b64url(createHmac("sha256", secret()).update(data).digest());
}

/** Compare two strings without leaking length or content through timing. */
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  // timingSafeEqual throws on length mismatch, which would itself be a leak;
  // hash both sides to a fixed width first.
  const ah = createHmac("sha256", secret()).update(ab).digest();
  const bh = createHmac("sha256", secret()).update(bb).digest();
  return timingSafeEqual(ah, bh);
}

export type Session = {
  user: string;
  exp: number;
  /**
   * Tool ids this session may reach. The tools read this and enforce it
   * themselves -- permissions that only filtered the launcher would be
   * decoration, since anyone could type a tool's hostname directly.
   *
   * Optional so that a token minted before grants existed still verifies. The
   * tools treat an absent claim as "no opinion, allow", which is what lets the
   * three apps be deployed in any order without locking anyone out. Once every
   * tool is deployed, the portal always sets it.
   */
  tools?: string[];
  /** Portal-side only: gates user management. Tools have no use for it. */
  admin?: boolean;
};

export function createSessionToken(subject: {
  user: string;
  tools: string[];
  admin: boolean;
}): string {
  const payload: Session = {
    user: subject.user,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
    tools: subject.tools,
    admin: subject.admin,
  };
  const body = b64url(Buffer.from(JSON.stringify(payload)));
  return `${body}.${sign(body)}`;
}

/** Returns the session, or null if the token is absent, forged or expired. */
export function verifySessionToken(token: string | undefined): Session | null {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot < 1) return null;

  const body = token.slice(0, dot);
  const mac = token.slice(dot + 1);
  if (!safeEqual(mac, sign(body))) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as Session;
    if (typeof parsed.exp !== "number" || parsed.exp < Date.now() / 1000) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * The attributes the session cookie is written with -- and, identically, the
 * ones it must be deleted with. A cookie set with a Domain can only be cleared
 * by a Set-Cookie carrying the same Domain, so sign-out has to reuse this or it
 * silently leaves the session alive on every other subdomain.
 */
export function sessionCookieOptions() {
  // Unset locally, so the cookie stays host-only on localhost. In production
  // set it to `.skalable.fr` to cover every subtool.
  const domain = process.env.SESSION_COOKIE_DOMAIN?.trim() || undefined;

  return {
    httpOnly: true,
    // Secure would make the cookie unusable over plain http on localhost.
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    ...(domain ? { domain } : {}),
  };
}

export const SESSION_MAX_AGE = SESSION_TTL_SECONDS;

// --- password ---------------------------------------------------------------
// Stored as scrypt:<saltHex>:<hashHex> in AUTH_PASSWORD_HASH. scrypt is
// memory-hard and built into Node, so no bcrypt/argon2 native dependency.
//
// The separator is ':' rather than the conventional '$' on purpose. This value
// lives in an env file that deploy/remote-deploy.sh sources with `set -a; .`,
// and the shell would expand a '$'-prefixed segment to nothing -- silently
// corrupting the hash so every login fails.

const SCRYPT_KEYLEN = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN);
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split(":");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;

  const expected = Buffer.from(hashHex, "hex");
  if (expected.length !== SCRYPT_KEYLEN) return false;

  const actual = scryptSync(password, Buffer.from(saltHex, "hex"), SCRYPT_KEYLEN);
  return timingSafeEqual(actual, expected);
}

export function checkCredentials(user: string, password: string): boolean {
  const expectedUser = process.env.AUTH_USERNAME;
  const stored = process.env.AUTH_PASSWORD_HASH;
  if (!expectedUser || !stored) {
    throw new Error("AUTH_USERNAME / AUTH_PASSWORD_HASH are not configured");
  }
  // Evaluate both sides regardless of the username result, so a wrong username
  // and a wrong password take the same time.
  const userOk = safeEqual(user, expectedUser);
  const passOk = verifyPassword(password, stored);
  return userOk && passOk;
}
