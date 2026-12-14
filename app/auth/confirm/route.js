import { NextResponse } from "next/server";
import { createAuthClient } from "@/lib/auth/session";

const ALLOWED_TYPES = new Set(["invite", "recovery", "signup", "magiclink", "email"]);

/**
 * Landing route for Supabase email links (team invites and password resets):
 *   /auth/confirm?token_hash=...&type=invite|recovery
 * Verifies the one-time token, which starts a session, then sends the user to
 * their profile to choose a password.
 */
export async function GET(request) {
  const { searchParams, origin } = new URL(request.url);
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");

  if (tokenHash && ALLOWED_TYPES.has(type)) {
    const supabase = await createAuthClient();
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (!error) {
      const next = type === "invite" || type === "recovery" ? "/profile?setPassword=1" : "/";
      return NextResponse.redirect(new URL(next, origin));
    }
  }

  const loginUrl = new URL("/login", origin);
  loginUrl.searchParams.set("error", "This link is invalid or has expired. Ask an admin for a new one.");
  return NextResponse.redirect(loginUrl);
}
