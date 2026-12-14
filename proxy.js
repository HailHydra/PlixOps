import { NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { getSupabaseAuthKey, getSupabaseUrl } from "./lib/supabase/server";

/**
 * Refreshes the Supabase session cookies on page requests (Server Components
 * cannot write cookies) and redirects based on a verified session.
 */
export async function proxy(request) {
  const { pathname } = request.nextUrl;

  const isStaticAsset = pathname.startsWith("/_next") || pathname.includes(".");
  if (isStaticAsset) return NextResponse.next();

  let response = NextResponse.next({ request });
  const supabase = createServerClient(getSupabaseUrl(), getSupabaseAuthKey(), {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
      },
    },
  });

  // getClaims verifies the JWT signature and expiry, refreshing it if needed.
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);

  const isLoginRoute = pathname.startsWith("/login");
  const isAuthCallback = pathname.startsWith("/auth/");

  const redirectTo = (path) => {
    const redirect = NextResponse.redirect(new URL(path, request.url));
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    return redirect;
  };

  if (!signedIn && !isLoginRoute && !isAuthCallback) return redirectTo("/login");
  if (signedIn && isLoginRoute) return redirectTo("/");
  return response;
}

export const config = {
  // API routes perform their own authentication and validation. Excluding
  // them also avoids Proxy's 10 MB request-body buffer truncating video cuts.
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
