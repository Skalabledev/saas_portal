// Next 16 renamed Middleware to Proxy; this file must sit at the project root,
// alongside app/. It runs on the Node.js runtime, so node:crypto works here.
//
// This is the gate that makes every route private, including /go/<tool> -- the
// short links are the portal's whole point, so they must not be a way around
// the login. The signed cookie is verified in full (it is stateless, so there
// is no cheaper "optimistic" check to defer), but route handlers and actions
// must still not assume it ran -- see lib/auth-actions.ts requireSession().

import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth";

export function proxy(request: NextRequest) {
  const session = verifySessionToken(
    request.cookies.get(SESSION_COOKIE)?.value,
  );
  if (session) return NextResponse.next();

  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  // Send the user back where they were aiming once they authenticate, so a
  // bookmarked /go/clients survives an expired session.
  const target = request.nextUrl.pathname + request.nextUrl.search;
  if (target && target !== "/") url.searchParams.set("next", target);

  return NextResponse.redirect(url);
}

export const config = {
  // Everything except the login page itself, the Google sign-in round trip
  // (which IS the login, for those who use it), password recovery (which is
  // for people who cannot log in), Next's own static output, and the favicon.
  matcher: [
    "/((?!login|auth/google|forgot-password|reset-password|_next/static|_next/image|favicon.ico).*)",
  ],
};
