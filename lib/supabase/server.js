import { createClient } from "@supabase/supabase-js";

export function getSupabaseUrl() {
  return process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
}

function getServiceKey() {
  return process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
}

/**
 * Key used by the cookie-based auth client. The publishable (anon) key is the
 * intended one; the secret key is accepted as a fallback because the auth
 * client only talks to Supabase Auth from the server, never from the browser.
 */
export function getSupabaseAuthKey() {
  return (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    getServiceKey()
  );
}

export function hasSupabaseConfig() {
  return Boolean(getSupabaseUrl() && getServiceKey());
}

let adminClient = null;

/** Service-role client for server-side data access. Bypasses RLS: never expose it. */
export function createAdminClient() {
  if (!hasSupabaseConfig()) {
    throw Object.assign(
      new Error("Supabase is not configured. Set SUPABASE_URL and SUPABASE_SECRET_KEY."),
      { status: 503 }
    );
  }
  if (!adminClient) {
    adminClient = createClient(getSupabaseUrl(), getServiceKey(), {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return adminClient;
}

let workspaceIdPromise = null;

/** The single Plix Ops workspace every task, member and notification belongs to. */
export function getWorkspaceId() {
  if (!workspaceIdPromise) {
    workspaceIdPromise = createAdminClient()
      .from("workspaces")
      .select("id")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) throw new Error(`Workspace lookup failed: ${error.message}`);
        if (!data?.id) throw new Error("No workspace exists in Supabase. Run scripts/provision-team.mjs first.");
        return data.id;
      })
      .catch((error) => {
        workspaceIdPromise = null;
        throw error;
      });
  }
  return workspaceIdPromise;
}
