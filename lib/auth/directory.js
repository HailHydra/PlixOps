import { createAdminClient, getWorkspaceId } from "@/lib/supabase/server";
import { FALLBACK_VIDEO_EDITOR } from "@/lib/workflow/constants";

export const TEAM_LABELS = {
  brand: "Brand Team",
  content: "Content Team",
  video: "Video Team",
  edit: "Video Team",
  performance: "Performance Team",
  administrator: "Operations Admin",
  master_admin: "Master Admin",
};

const CACHE_TTL_MS = 30_000;
let cache = { users: null, expiresAt: 0 };

function initialsFor(name, email) {
  const source = String(name || email || "U").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

function toAppUser(member, profile) {
  const name = profile?.full_name || profile?.email?.split("@")[0] || "Team Member";
  return {
    id: member.user_id,
    email: profile?.email || "",
    name,
    phone: profile?.phone || "",
    initials: profile?.initials || initialsFor(name, profile?.email),
    tone: profile?.tone || "slate",
    role: member.team,
    teamName: member.team_name || TEAM_LABELS[member.team] || "Team Member",
    isTeamLead: Boolean(member.is_team_lead),
  };
}

const FALLBACK_EDITOR_USER = {
  ...FALLBACK_VIDEO_EDITOR,
  email: "",
  phone: "",
  initials: "O",
  tone: "slate",
  teamName: "Video Team",
  isTeamLead: false,
  isPlaceholder: true,
};

/**
 * All workspace members as app users, plus the "Other" placeholder editor.
 * Cached briefly per server instance; pass { fresh: true } to bypass.
 */
export async function listWorkspaceUsers({ fresh = false } = {}) {
  if (!fresh && cache.users && cache.expiresAt > Date.now()) return cache.users;

  const client = createAdminClient();
  const workspaceId = await getWorkspaceId();
  const { data: members, error } = await client
    .from("workspace_members")
    .select("user_id, team, team_name, is_team_lead")
    .eq("workspace_id", workspaceId);
  if (error) throw new Error(`Team lookup failed: ${error.message}`);

  const ids = (members || []).map((m) => m.user_id);
  const { data: profiles, error: profileError } = ids.length
    ? await client.from("profiles").select("id, full_name, email, phone, initials, tone").in("id", ids)
    : { data: [], error: null };
  if (profileError) throw new Error(`Profile lookup failed: ${profileError.message}`);

  const profileById = new Map((profiles || []).map((p) => [p.id, p]));
  const users = (members || []).map((m) => toAppUser(m, profileById.get(m.user_id)));
  users.sort((a, b) => a.name.localeCompare(b.name));
  users.push(FALLBACK_EDITOR_USER);

  cache = { users, expiresAt: Date.now() + CACHE_TTL_MS };
  return users;
}

/** A single member by Supabase user id, read fresh so role changes apply immediately. */
export async function getWorkspaceUser(userId) {
  if (!userId) return null;
  const client = createAdminClient();
  const workspaceId = await getWorkspaceId();
  const [{ data: member, error }, { data: profile }] = await Promise.all([
    client
      .from("workspace_members")
      .select("user_id, team, team_name, is_team_lead")
      .eq("workspace_id", workspaceId)
      .eq("user_id", userId)
      .maybeSingle(),
    client.from("profiles").select("id, full_name, email, phone, initials, tone").eq("id", userId).maybeSingle(),
  ]);
  if (error) throw new Error(`Team lookup failed: ${error.message}`);
  // No workspace membership means no access, even with a valid Supabase login.
  if (!member) return null;
  return toAppUser(member, profile);
}

export function invalidateUserDirectory() {
  cache = { users: null, expiresAt: 0 };
}
