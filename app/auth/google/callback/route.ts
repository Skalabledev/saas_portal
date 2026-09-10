import { timingSafeEqual } from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  createSessionToken,
  sessionCookieOptions,
} from "@/lib/auth";
import {
  decodeIdToken,
  exchangeCode,
  googleConfig,
  HANDSHAKE_COOKIE,
  type Handshake,
  portalUrl,
  validateIdToken,
} from "@/lib/google-auth";
import { resolveReturnUrl } from "@/lib/return-url";
import { authenticateGoogle } from "@/lib/users";

// Step two: Google sends the browser back here with a one-time code. Check it
// is the browser we sent, trade the code for an ID token, check the account is
// one of ours, and mint the ordinary session cookie.
//
// Every failure lands on /login?error=... rather than a bare status page: the
// visitor is mid-sign-in, and the login page is where they can try again.

export const dynamic = "force-dynamic";

function readHandshake(raw: string | undefined): Handshake | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (
      typeof parsed?.state !== "string" ||
      typeof parsed?.verifier !== "string" ||
      typeof parsed?.next !== "string"
    )
      return null;
    return parsed;
  } catch {
    return null;
  }
}

function sameState(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export async function GET(request: NextRequest) {
  const fail = (error: string) => {
    const response = NextResponse.redirect(
      portalUrl(`/login?error=${error}`, request.url),
    );
    clearHandshake(response);
    return response;
  };

  const config = googleConfig();
  if (!config) return fail("google_off");

  const handshake = readHandshake(request.cookies.get(HANDSHAKE_COOKIE)?.value);
  const params = request.nextUrl.searchParams;
  const state = params.get("state");
  const code = params.get("code");

  // No handshake cookie: the ten minutes ran out, or this callback URL was
  // pasted into a browser that never started a flow -- which is exactly the
  // login-CSRF shape `state` exists to refuse.
  if (!handshake || !state || !sameState(state, handshake.state))
    return fail("google_state");

  // The visitor pressed Cancel on Google's screen. Not a fault of ours.
  if (params.get("error") === "access_denied") return fail("google_cancelled");
  if (!code) return fail("google");

  let idToken: string;
  try {
    idToken = await exchangeCode(config, code, handshake.verifier);
  } catch (error) {
    console.error("google sign-in:", error);
    return fail("google");
  }

  const result = validateIdToken(decodeIdToken(idToken), config.clientId);
  if ("failure" in result) {
    console.error("google sign-in: id token rejected:", result.failure);
    return fail("google");
  }

  // Google vouches for the address; the user table says whose it is. No row
  // (or a disabled one) is the one failure the visitor can act on -- it is
  // them, on the wrong account -- so it gets its own message.
  const principal = await authenticateGoogle(result.email);
  if (!principal) return fail("google_not_allowed");

  // From here on this is a password sign-in in every respect: same cookie,
  // same token format, same claims from the same row, same reach across
  // *.skalable.fr.
  const response = NextResponse.redirect(
    portalUrl(resolveReturnUrl(handshake.next), request.url),
  );
  response.cookies.set(
    SESSION_COOKIE,
    createSessionToken({
      user: principal.username,
      tools: principal.tools,
      admin: principal.isAdmin,
    }),
    { ...sessionCookieOptions(), maxAge: SESSION_MAX_AGE },
  );
  clearHandshake(response);
  return response;
}

// Delete with the same path it was set with, or the browser keeps the old one.
function clearHandshake(response: NextResponse) {
  response.cookies.set(HANDSHAKE_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/auth/google",
    maxAge: 0,
  });
}
