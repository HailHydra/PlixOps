import { cache } from "react";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { getSupabaseAuthKey, getSupabaseUrl } from "@/lib/supabase/server";
import { getWorkspaceUser } from "./directory";

/**
 * Supabase Auth client bound to the request cookies. Supabase stores a signed,
 * expiring access token plus a refresh token in `sb-*` cookies; this client
 * reads, refreshes and writes them.
 */
export async function createAuthClient() {
  const cookieStore = await cookies();
  return createServerClient(getSupabaseUrl(), getSupabaseAuthKey(), {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {
          // Server Components cannot set cookies; proxy.js refreshes the session instead.
        }
      },
    },
  });
}

/**
 * The signed-in workspace member, or null. The user id comes from the
 * verified Supabase JWT (getClaims checks the signature and expiry); role and
 * team come from workspace_members, never from the cookie.
 */
export const getServerSession = cache(async () => {
  try {
    const supabase = await createAuthClient();
    const { data, error } = await supabase.auth.getClaims();
    const userId = data?.claims?.sub;
    if (error || !userId) return null;
    return await getWorkspaceUser(userId);
  } catch (error) {
    console.error("Session lookup failed:", error.message);
    return null;
  }
});
