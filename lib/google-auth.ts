// "Sign in with Google" for the portal, dependency-free: the whole flow is
// three redirects and one server-to-server POST, and pulling in an auth
// library for that would add a moving part to an app whose selling point is
// having none.
//
// This is OpenID Connect's authorization-code flow with PKCE. The result is the
// SAME session token lib/auth.ts mints for a password sign-in -- `user` is the
// Google account's email -- so nothing downstream changes: the tools keep
// verifying the cookie they already know how to verify.
//
// The security-relevant decisions, in one place:
//
//   - Who may sign in is decided by the user table, not here: a verified Google
//     email has to match a row's `email` (or the break-glass admin's
//     AUTH_EMAIL). Any Google account can complete the dance; that match is
//     what turns "has a Google account" into "is this user". See
//     lib/users.ts authenticateGoogle.
//   - The ID token's signature is not checked. It arrives in the response to
//     our own POST to Google's token endpoint, over TLS, authenticated with our
//     client secret -- Google's own guidance is that a token obtained that way
//     needs no signature check, only claim validation. That is what
//     validateIdToken does. (A token handed to us by a browser would be a
//     different matter; we never accept one.)
//   - `state` binds the callback to the browser that started the flow, and the
//     PKCE verifier binds the code exchange to this server. Both live in a
//     short-lived, host-only cookie; see app/auth/google/*.

import { createHash, randomBytes } from "crypto";

const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

/** The one path Google is allowed to send people back to. */
export const CALLBACK_PATH = "/auth/google/callback";

/**
 * Holds the state and PKCE verifier for the ten minutes between leaving for
 * Google and coming back. Named after this app rather than the estate, and
 * deliberately NOT given SESSION_COOKIE_DOMAIN: the callback is on this host.
 */
export const HANDSHAKE_COOKIE = "saas_google_oauth";
export const HANDSHAKE_MAX_AGE = 10 * 60;

// --- configuration ----------------------------------------------------------

export type GoogleConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

/**
 * Off unless every piece is present. Read at call time, like lib/tools.ts,
 * because the standalone server gets its environment from systemd, not from
 * the build.
 */
export function googleConfig(): GoogleConfig | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const base = process.env.APP_BASE_URL?.trim();
  if (!clientId || !clientSecret || !base) return null;

  let redirectUri: string;
  try {
    // APP_BASE_URL rather than the request's own origin: behind nginx the
    // scheme is only a header, and a redirect_uri that does not match the one
    // registered in the Google console -- byte for byte -- is refused.
    redirectUri = new URL(CALLBACK_PATH, base).toString();
  } catch {
    return null;
  }

  return { clientId, clientSecret, redirectUri };
}

export function googleSignInEnabled(): boolean {
  return googleConfig() !== null;
}

/**
 * An absolute URL on this portal, for a redirect out of a route handler.
 *
 * Not `request.url`: the standalone server reports its bind address there
 * (`http://127.0.0.1:3002` behind nginx), and a Location built on that sends
 * the browser to a host it cannot reach. APP_BASE_URL is what the browser
 * sees. The request URL is only the fallback for a portal with no base set,
 * where Google sign-in is off anyway.
 */
export function portalUrl(path: string, requestUrl: string): URL {
  return new URL(path, process.env.APP_BASE_URL?.trim() || requestUrl);
}

// --- the outbound leg -------------------------------------------------------

export type Handshake = { state: string; verifier: string; next: string };

const b64url = (b: Buffer) => b.toString("base64url");

export function newHandshake(next: string): Handshake {
  return {
    state: b64url(randomBytes(24)),
    // RFC 7636: 43..128 chars from the unreserved set. 32 random bytes in
    // base64url is exactly 43.
    verifier: b64url(randomBytes(32)),
    next,
  };
}

export function codeChallenge(verifier: string): string {
  return b64url(createHash("sha256").update(verifier).digest());
}

export function authorizationUrl(
  config: GoogleConfig,
  handshake: Handshake,
): string {
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("response_type", "code");
  // `email` is the identity we key on; `profile` is not requested because
  // nothing here displays a name or a picture.
  url.searchParams.set("scope", "openid email");
  url.searchParams.set("state", handshake.state);
  url.searchParams.set("code_challenge", codeChallenge(handshake.verifier));
  url.searchParams.set("code_challenge_method", "S256");
  // No refresh token is wanted -- the portal holds no Google access after the
  // sign-in completes -- so do not ask for offline access or force consent.
  url.searchParams.set("prompt", "select_account");
  return url.toString();
}

// --- the return leg ---------------------------------------------------------

export type IdTokenClaims = {
  iss?: string;
  aud?: string;
  exp?: number;
  email?: string;
  email_verified?: boolean;
  sub?: string;
};

/**
 * Trade the one-time code for tokens. Returns the raw ID token; the caller
 * validates it. Throws on any transport or protocol failure -- there is no
 * partial success to report.
 */
export async function exchangeCode(
  config: GoogleConfig,
  code: string,
  verifier: string,
): Promise<string> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.redirectUri,
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
  });

  const body = (await res.json().catch(() => ({}))) as {
    id_token?: unknown;
    error?: unknown;
    error_description?: unknown;
  };

  if (!res.ok || typeof body.id_token !== "string") {
    throw new Error(
      `google token endpoint: ${res.status} ${String(body.error ?? "")} ${String(
        body.error_description ?? "",
      )}`.trim(),
    );
  }
  return body.id_token;
}

/** The payload segment of a JWT, decoded and nothing more. */
export function decodeIdToken(idToken: string): IdTokenClaims | null {
  const parts = idToken.split(".");
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

export type ValidationFailure =
  | "malformed"
  | "issuer"
  | "audience"
  | "expired"
  | "unverified-email";

/**
 * Claim checks on an ID token obtained straight from the token endpoint (see
 * the header comment on why that, and only that, makes skipping the signature
 * acceptable). Returns the verified email, lowercased, or the reason not to.
 * Whether that email belongs to anyone is the user store's question.
 */
export function validateIdToken(
  claims: IdTokenClaims | null,
  clientId: string,
  now = Date.now(),
): { email: string } | { failure: ValidationFailure } {
  if (!claims) return { failure: "malformed" };

  if (claims.iss !== "https://accounts.google.com" && claims.iss !== "accounts.google.com")
    return { failure: "issuer" };
  if (claims.aud !== clientId) return { failure: "audience" };
  if (typeof claims.exp !== "number" || claims.exp * 1000 < now)
    return { failure: "expired" };

  // Google will happily assert an email the account holder has not proven they
  // own. Matching users on unverified addresses would let anyone claim one.
  if (typeof claims.email !== "string" || claims.email_verified !== true)
    return { failure: "unverified-email" };

  return { email: claims.email.trim().toLowerCase() };
}
