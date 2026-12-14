import { NextResponse } from "next/server";
import { createAuthClient } from "@/lib/auth/session";

// Cookie written by the old unsigned session scheme; cleared so it doesn't linger.
const LEGACY_SESSION_COOKIE = "plix_auth_session";

export async function POST() {
  try {
    const supabase = await createAuthClient();
    await supabase.auth.signOut();
  } catch {
    // Signing out locally still clears the session cookies below.
  }
  const response = NextResponse.json({ success: true });
  response.cookies.delete(LEGACY_SESSION_COOKIE);
  return response;
}
