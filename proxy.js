import { NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "./lib/auth/session";

export function proxy(request) {
  const { pathname } = request.nextUrl;
  const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;

  const isAuthRoute = pathname.startsWith("/login");
  const isApiRoute = pathname.startsWith("/api");
  const isStaticAsset =
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon.ico") ||
    pathname.includes(".");

  if (isStaticAsset || isApiRoute) {
    return NextResponse.next();
  }

  if (!sessionToken && !isAuthRoute) {
    const loginUrl = new URL("/login", request.url);
    return NextResponse.redirect(loginUrl);
  }

  if (sessionToken && isAuthRoute) {
    const dashboardUrl = new URL("/", request.url);
    return NextResponse.redirect(dashboardUrl);
  }

  return NextResponse.next();
}

export const config = {
  // API routes perform their own authentication and validation. Excluding
  // them also avoids Proxy's 10 MB request-body buffer truncating video cuts.
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
