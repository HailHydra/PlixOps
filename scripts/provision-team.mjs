#!/usr/bin/env node
/**
 * Creates Supabase Auth accounts + workspace memberships for the Plix Ops team,
 * and optionally emails each person a link to set their password.
 *
 *   node --env-file=.env scripts/provision-team.mjs                 # dry run: show what would change
 *   node --env-file=.env scripts/provision-team.mjs --apply         # create accounts / memberships
 *   node --env-file=.env scripts/provision-team.mjs --invite --app-url=https://ops.example.com [--only=a@plixlife.com,b@plixlife.com]
 *
 * Accounts are created without a password, so nobody can sign in until they
 * open their invite link. Existing members keep their current team unless
 * --update-roles is passed. Invite emails go out through the Gmail API
 * credentials in .env (GMAIL_CLIENT_ID / _SECRET / _REFRESH_TOKEN / _SENDER_EMAIL).
 */
import { createClient } from "@supabase/supabase-js";

const TEAM = [
  { name: "Himani", email: "himani@plixlife.com", team: "content" },
  { name: "Zoha", email: "zoha@plixlife.com", team: "content" },
  { name: "Tanmay", email: "tanmay@plixlife.com", team: "content" },
  { name: "Amit", email: "amit@plixlife.com", team: "content" },
  { name: "Aman", email: "aman@plixlife.com", team: "edit" },
  { name: "Pranav", email: "pranav@plixlife.com", team: "edit" },
  { name: "Sahil", email: "sahil@plixlife.com", team: "edit" },
  { name: "Atharva", email: "atharva@plixlife.com", team: "edit" },
  { name: "Omkar", email: "omkar@plixlife.com", team: "edit" },
  { name: "Piyush", email: "piyush@plixlife.com", team: "edit" },
  { name: "Paras", email: "paras@plixlife.com", team: "edit" },
  { name: "Hannan", email: "hannan@plixlife.com", team: "edit" },
  { name: "Chirag", email: "chirag@plixlife.com", team: "edit" },
  { name: "Yogesh", email: "yogesh@plixlife.com", team: "edit", isTeamLead: true },
  { name: "Vihang", email: "vihang@plixlife.com", team: "edit", isTeamLead: true },
  { name: "Pratik", email: "pratik@plixlife.com", team: "edit", isTeamLead: true },
  { name: "Pritam", email: "pritam@plixlife.com", team: "edit", isTeamLead: true },
  { name: "Yashasvi", email: "yashasvi@plixlife.com", team: "administrator" },
  { name: "Sanjeet", email: "sanjeet@plixlife.com", team: "brand" },
  { name: "Performance Team", email: "perf@plixlife.com", team: "performance" },
];

const TEAM_LABELS = {
  brand: "Brand Team",
  content: "Content Team",
  edit: "Video Team",
  video: "Video Team",
  performance: "Performance Team",
  administrator: "Operations Admin",
  master_admin: "Master Admin",
};

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");

const apply = flag("apply") || flag("invite");
const updateRoles = flag("update-roles");
const only = option("only")?.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
const appUrl = option("app-url") || process.env.NEXT_PUBLIC_APP_URL;

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Set SUPABASE_URL and SUPABASE_SECRET_KEY (run with --env-file=.env).");
  process.exit(1);
}
const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });

const teamName = (member) =>
  member.isTeamLead && ["edit", "video"].includes(member.team) ? "Editing Manager" : TEAM_LABELS[member.team];

async function listAuthUsers() {
  const users = [];
  for (let page = 1; ; page += 1) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    users.push(...data.users);
    if (data.users.length < 1000) return users;
  }
}

async function getWorkspaceId() {
  const { data, error } = await supabase.from("workspaces").select("id").order("created_at").limit(1).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("No workspace row exists. Create one (or sign up the first admin) before provisioning.");
  return data.id;
}

async function provision() {
  const workspaceId = await getWorkspaceId();
  const authByEmail = new Map((await listAuthUsers()).map((u) => [u.email?.toLowerCase(), u]));
  const { data: members, error } = await supabase
    .from("workspace_members")
    .select("user_id, team, team_name, is_team_lead")
    .eq("workspace_id", workspaceId);
  if (error) throw error;
  const memberById = new Map(members.map((m) => [m.user_id, m]));

  const targets = TEAM.filter((m) => !only || only.includes(m.email));
  for (const member of targets) {
    let authUser = authByEmail.get(member.email);
    const actions = [];

    if (!authUser) {
      actions.push("create account");
      if (apply) {
        const { data, error: createError } = await supabase.auth.admin.createUser({
          email: member.email,
          email_confirm: true,
          user_metadata: { full_name: member.name, team: member.team },
        });
        if (createError) throw new Error(`${member.email}: ${createError.message}`);
        authUser = data.user;
      }
    }

    const existing = authUser ? memberById.get(authUser.id) : null;
    const desired = {
      team: member.team,
      team_name: teamName(member),
      is_team_lead: Boolean(member.isTeamLead),
    };
    const differs = existing && (existing.team !== desired.team || existing.is_team_lead !== desired.is_team_lead);

    if (!existing || (differs && updateRoles)) {
      actions.push(existing ? `change team ${existing.team} -> ${desired.team}` : `add to ${desired.team_name}`);
      if (apply && authUser) {
        const { error: memberError } = await supabase
          .from("workspace_members")
          .upsert({ workspace_id: workspaceId, user_id: authUser.id, ...desired });
        if (memberError) throw new Error(`${member.email}: ${memberError.message}`);
      }
    } else if (differs) {
      actions.push(`keeps team ${existing.team} (listed as ${desired.team}; pass --update-roles to change)`);
    }

    console.log(`${member.email.padEnd(26)} ${actions.length ? actions.join(", ") : "up to date"}`);
  }
  if (!apply) console.log("\nDry run only. Re-run with --apply to make these changes.");
  return targets;
}

// ------------------------------------------------------------------ invites --

async function gmailAccessToken() {
  const { GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN } = process.env;
  if (!GMAIL_CLIENT_ID || !GMAIL_CLIENT_SECRET || !GMAIL_REFRESH_TOKEN) {
    throw new Error("Set GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET and GMAIL_REFRESH_TOKEN to send invites.");
  }
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: GMAIL_CLIENT_ID,
      client_secret: GMAIL_CLIENT_SECRET,
      refresh_token: GMAIL_REFRESH_TOKEN,
      grant_type: "refresh_token",
    }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(`Gmail token refresh failed: ${body.error_description || body.error}`);
  return body.access_token;
}

async function sendInvite(accessToken, member, link) {
  const sender = process.env.GMAIL_SENDER_EMAIL || "me";
  const html = `<p>Hi ${member.name},</p>
<p>Your Plix Ops account is ready. Open the link below to choose your password and sign in:</p>
<p><a href="${link}">Set my Plix Ops password</a></p>
<p>The link works once and expires in 24 hours. If it has expired, ask an admin for a new one.</p>`;
  const mime = [
    `From: Plix Ops <${sender}>`,
    `To: ${member.email}`,
    "Subject: Your Plix Ops account",
    "MIME-Version: 1.0",
    'Content-Type: text/html; charset="UTF-8"',
    "",
    html,
  ].join("\r\n");
  const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: Buffer.from(mime).toString("base64url") }),
  });
  if (!response.ok) throw new Error(`Gmail send to ${member.email} failed: ${await response.text()}`);
}

async function invite(targets) {
  if (!appUrl || /localhost|127\.0\.0\.1/.test(appUrl)) {
    throw new Error("Pass --app-url=<the deployed URL> so invite links open the real app.");
  }
  const accessToken = await gmailAccessToken();
  for (const member of targets) {
    const { data, error } = await supabase.auth.admin.generateLink({ type: "recovery", email: member.email });
    if (error) throw new Error(`${member.email}: ${error.message}`);
    const link = new URL("/auth/confirm", appUrl);
    link.searchParams.set("token_hash", data.properties.hashed_token);
    link.searchParams.set("type", "recovery");
    await sendInvite(accessToken, member, link.toString());
    console.log(`invited ${member.email}`);
  }
}

const targets = await provision();
if (flag("invite")) await invite(targets);
