#!/usr/bin/env node
/**
 * Uploads the production secrets from your local .env to the Cloudflare Worker
 * in one `wrangler secret bulk` call. Values never print to the terminal.
 *
 *   node --env-file=.env scripts/cf-secrets.mjs            # show which names would be sent
 *   node --env-file=.env scripts/cf-secrets.mjs --apply    # upload them
 *
 * - Only the names in SECRET_NAMES are sent (no file paths or dev-only settings).
 * - GOOGLE_SERVICE_ACCOUNT_JSON is read from credentials/google-service-account.json
 *   (or GOOGLE_SERVICE_ACCOUNT_FILE) when it is not set in .env.
 * - VIDEO_ARCHIVE_CRON_SECRET is generated when missing; only the Worker uses it.
 * - R2_BUCKET is a plain variable in wrangler.jsonc, not a secret.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SECRET_NAMES = [
  "SUPABASE_URL",
  "SUPABASE_SECRET_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_APP_URL",
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "GOOGLE_SERVICE_ACCOUNT_JSON",
  "GOOGLE_DELEGATED_USER",
  "GOOGLE_DRIVE_VIDEO_ARCHIVE_FOLDER_ID",
  "GOOGLE_DRIVE_FINAL_VIDEO_FOLDER_ID",
  "GOOGLE_DRIVE_CLIENT_ID",
  "GOOGLE_DRIVE_CLIENT_SECRET",
  "GOOGLE_DRIVE_REFRESH_TOKEN",
  "GOOGLE_DRIVE_REDIRECT_URI",
  "GOOGLE_SHEETS_SPREADSHEET_ID",
  "GOOGLE_SHEETS_SYNC_TAB_NAME",
  "GMAIL_CLIENT_ID",
  "GMAIL_CLIENT_SECRET",
  "GMAIL_REFRESH_TOKEN",
  "GMAIL_SENDER_EMAIL",
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_PHONE_NUMBER",
  "FAST2SMS_API_KEY",
  "SMS_GATEWAY_WEBHOOK_URL",
  "VIDEO_ARCHIVE_CRON_SECRET",
];

const apply = process.argv.includes("--apply");
const root = path.resolve(import.meta.dirname, "..");
const secrets = {};

for (const name of SECRET_NAMES) {
  const value = process.env[name]?.trim();
  if (value) secrets[name] = value;
}

if (!secrets.GOOGLE_SERVICE_ACCOUNT_JSON) {
  const file = process.env.GOOGLE_SERVICE_ACCOUNT_FILE || path.join(root, "credentials", "google-service-account.json");
  if (fs.existsSync(file)) secrets.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify(JSON.parse(fs.readFileSync(file, "utf8")));
}
if (!secrets.VIDEO_ARCHIVE_CRON_SECRET) secrets.VIDEO_ARCHIVE_CRON_SECRET = randomBytes(24).toString("base64url");

const missing = ["SUPABASE_URL", "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"].filter((n) => !secrets[n]);
if (!secrets.SUPABASE_SECRET_KEY && !secrets.SUPABASE_SERVICE_ROLE_KEY) missing.push("SUPABASE_SECRET_KEY");

console.log(`Secrets to upload (${Object.keys(secrets).length}): ${Object.keys(secrets).join(", ")}`);
if (missing.length) console.warn(`Missing (features depending on them will not work): ${missing.join(", ")}`);
if (!apply) {
  console.log("\nDry run. Re-run with --apply to upload.");
  process.exit(0);
}

const tempFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "plix-secrets-")), "secrets.json");
fs.writeFileSync(tempFile, JSON.stringify(secrets), { mode: 0o600 });
try {
  const result = spawnSync("npx", ["wrangler", "secret", "bulk", tempFile], {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  process.exitCode = result.status ?? 1;
} finally {
  fs.rmSync(path.dirname(tempFile), { recursive: true, force: true });
}
