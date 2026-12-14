import { createClient } from "@supabase/supabase-js";
import { createServerSupabaseClient } from "@/lib/master-admin/tracker-data";

const TEAM_LABELS = {
  brand: "Brand Team",
  content: "Content Team",
  video: "Video Team",
  edit: "Video Team",
  performance: "Performance Team",
  administrator: "Operations Admin",
  master_admin: "Master Admin",
};

function getAuthClient() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function initialsFor(name, email) {
  const source = String(name || email || "U").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

async function hydrateSupabaseUser(adminClient, authUser) {
  const [{ data: profile }, { data: membership }] = await Promise.all([
    adminClient
      .from("profiles")
      .select("id, full_name, email, phone, initials, tone")
      .eq("id", authUser.id)
      .maybeSingle(),
    adminClient
      .from("workspace_members")
      .select("team, team_name, is_team_lead")
      .eq("user_id", authUser.id)
      .limit(1)
      .maybeSingle(),
  ]);

  const role = membership?.team || authUser.user_metadata?.team || "content";
  const name =
    profile?.full_name ||
    authUser.user_metadata?.full_name ||
    authUser.email?.split("@")[0] ||
    "Team Member";

  return {
    id: authUser.id,
    email: profile?.email || authUser.email,
    name,
    phone: profile?.phone || authUser.user_metadata?.phone || "",
    initials: profile?.initials || initialsFor(name, authUser.email),
    tone: profile?.tone || "slate",
    role,
    teamName: membership?.team_name || (membership?.is_team_lead ? "Editing Manager" : TEAM_LABELS[role] || "Team Member"),
    isTeamLead: Boolean(membership?.is_team_lead),
  };
}

export async function signInWithSupabasePassword(email, password) {
  const authClient = getAuthClient();
  const adminClient = createServerSupabaseClient();
  if (!authClient || !adminClient) return null;

  const { data, error } = await authClient.auth.signInWithPassword({ email, password });
  if (error || !data?.user) {
    throw Object.assign(new Error(error?.message || "Invalid email or password"), { status: 401 });
  }
  return hydrateSupabaseUser(adminClient, data.user);
}

export async function signUpWithSupabase({ email, password, fullName, phone = "", team = "content", isTeamLead = false }) {
  const adminClient = createServerSupabaseClient();
  if (!adminClient) {
    throw Object.assign(
      new Error("Configure SUPABASE_URL and SUPABASE_SECRET_KEY in .env to enable new user sign-up."),
      { status: 503 }
    );
  }

  const { data: created, error: createError } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName, phone, team },
  });
  if (createError || !created?.user) {
    throw Object.assign(new Error(createError?.message || "Could not create user account"), { status: 400 });
  }

  const authUser = created.user;

  let { data: workspace } = await adminClient
    .from("workspaces")
    .select("id")
    .limit(1)
    .maybeSingle();

  if (!workspace?.id) {
    const { data: createdWs, error: wsError } = await adminClient
      .from("workspaces")
      .insert({ name: "Plix Ops", created_by: authUser.id })
      .select("id")
      .single();
    if (wsError) {
      throw Object.assign(new Error(`Workspace setup failed: ${wsError.message}`), { status: 500 });
    }
    workspace = createdWs;
  }

  const teamName = isTeamLead && ["edit", "video"].includes(team)
    ? "Editing Manager"
    : (TEAM_LABELS[team] || "Team Member");

  const { error: memberError } = await adminClient
    .from("workspace_members")
    .upsert({
      workspace_id: workspace.id,
      user_id: authUser.id,
      team,
      team_name: teamName,
      is_team_lead: Boolean(isTeamLead),
    });

  if (memberError) {
    throw Object.assign(new Error(`Team assignment failed: ${memberError.message}`), { status: 500 });
  }

  return hydrateSupabaseUser(adminClient, authUser);
}
