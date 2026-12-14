import { createAdminClient, getWorkspaceId } from "@/lib/supabase/server";
import { getWorkspaceUser, invalidateUserDirectory, TEAM_LABELS } from "./directory";

/**
 * Creates a Supabase Auth user and adds them to the workspace team.
 * The profiles row is created by the on_auth_user_created trigger.
 */
export async function signUpWithSupabase({ email, password, fullName, phone = "", team = "content", isTeamLead = false }) {
  const adminClient = createAdminClient();

  const { data: created, error: createError } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName, phone, team },
  });
  if (createError || !created?.user) {
    throw Object.assign(new Error(createError?.message || "Could not create user account"), { status: 400 });
  }

  const teamName = isTeamLead && ["edit", "video"].includes(team)
    ? "Editing Manager"
    : (TEAM_LABELS[team] || "Team Member");

  const { error: memberError } = await adminClient.from("workspace_members").upsert({
    workspace_id: await getWorkspaceId(),
    user_id: created.user.id,
    team,
    team_name: teamName,
    is_team_lead: Boolean(isTeamLead),
  });
  if (memberError) {
    throw Object.assign(new Error(`Team assignment failed: ${memberError.message}`), { status: 500 });
  }

  invalidateUserDirectory();
  return getWorkspaceUser(created.user.id);
}
