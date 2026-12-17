#!/usr/bin/env node
/**
 * Creates (or updates) an administrator account with a password you choose,
 * so you can sign in without waiting for an invite email.
 *
 *   node --env-file=.env scripts/set-admin-password.mjs --email=you@plixlife.com [--name="Your Name"]
 *
 * The password is read from the ADMIN_PASSWORD environment variable; if unset,
 * a random one is generated and printed once. Nothing is stored in the code.
 */
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
const email = arg("email")?.trim().toLowerCase();
const name = arg("name") || email?.split("@")[0];
if (!email) {
  console.error("Usage: node --env-file=.env scripts/set-admin-password.mjs --email=you@plixlife.com [--name=\"Name\"]");
  process.exit(1);
}

const password = process.env.ADMIN_PASSWORD || `Plix-${randomBytes(9).toString("base64url")}`;
if (password.length < 8) {
  console.error("ADMIN_PASSWORD must be at least 8 characters.");
  process.exit(1);
}

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Set SUPABASE_URL and SUPABASE_SECRET_KEY (run with --env-file=.env).");
  process.exit(1);
}
const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });

async function findUser() {
  for (let page = 1; ; page += 1) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const match = data.users.find((u) => u.email?.toLowerCase() === email);
    if (match || data.users.length < 1000) return match || null;
  }
}

const { data: workspace, error: wsError } = await supabase
  .from("workspaces").select("id").order("created_at").limit(1).maybeSingle();
if (wsError) throw wsError;
if (!workspace) throw new Error("No workspace row exists.");

let user = await findUser();
if (user) {
  const { error } = await supabase.auth.admin.updateUserById(user.id, { password, email_confirm: true });
  if (error) throw error;
  console.log(`Updated password for ${email}`);
} else {
  const { data, error } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: name, team: "administrator" },
  });
  if (error) throw error;
  user = data.user;
  console.log(`Created ${email}`);
}

const { error: memberError } = await supabase.from("workspace_members").upsert({
  workspace_id: workspace.id,
  user_id: user.id,
  team: "administrator",
  team_name: "Operations Admin",
  is_team_lead: false,
});
if (memberError) throw memberError;

console.log(`Role: administrator`);
if (!process.env.ADMIN_PASSWORD) console.log(`Password: ${password}`);
