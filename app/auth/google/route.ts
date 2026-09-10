import { NextResponse, type NextRequest } from "next/server";
import {
  authorizationUrl,
  googleConfig,
  HANDSHAKE_COOKIE,
  HANDSHAKE_MAX_AGE,
  newHandshake,
  portalUrl,
} from "@/lib/google-auth";

// Step one of "Sign in with Google": remember where the visitor was going,
// mint the state and PKCE verifier, and hand them to Google.
//
// A plain GET reached by a link, not a server action: the destination is
// another origin, and that has to be a full document navigation.
//
// Both /auth/google routes are let through by proxy.ts -- they are the login,
// so they cannot sit behind it.

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  const config = googleConfig();
  if (!config) {
    // Not configured is not an error the visitor can act on; the button is
    // hidden in that state, so this is someone typing the URL by hand.
    return NextResponse.redirect(portalUrl("/login?error=google_off", request.url));
  }

  // Not validated here -- that happens once, on the way back, in the callback.
  // Carrying it raw means the allowlist has one place to be right.
  const next = request.nextUrl.searchParams.get("next") ?? "";
  const handshake = newHandshake(next);

  const response = NextResponse.redirect(authorizationUrl(config, handshake));
  response.cookies.set(
    HANDSHAKE_COOKIE,
    Buffer.from(JSON.stringify(handshake)).toString("base64url"),
    {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      // Lax, not Strict: the callback is a top-level navigation arriving from
      // accounts.google.com, and a Strict cookie is withheld on exactly that.
      sameSite: "lax",
      // Only the callback ever reads it, so only the callback receives it.
      path: "/auth/google",
      maxAge: HANDSHAKE_MAX_AGE,
    },
  );
  return response;
}
