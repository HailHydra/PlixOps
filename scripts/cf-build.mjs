#!/usr/bin/env node
/**
 * Builds the Cloudflare Worker bundle without baking local secrets into it.
 *
 * `opennextjs-cloudflare build` copies every value from .env, .env.local and
 * .env.<mode>[.local] into the Worker code as fallbacks. Production secrets
 * belong in `wrangler secret put` instead, so this script moves the local env
 * files aside for the duration of the build and always puts them back.
 *
 *   node scripts/cf-build.mjs
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const SUFFIX = ".cf-build-hidden";
// Example files contain no secrets and are not read by the build anyway.
const isPrivateEnvFile = (name) => /^\.env(\..+)?$/.test(name) && !name.endsWith(".example");

function restore() {
  for (const name of fs.readdirSync(root)) {
    if (!name.endsWith(SUFFIX)) continue;
    const original = path.join(root, name.slice(0, -SUFFIX.length));
    if (fs.existsSync(original)) {
      console.warn(`[cf-build] ${path.basename(original)} exists; leaving ${name} in place for you to merge.`);
      continue;
    }
    fs.renameSync(path.join(root, name), original);
  }
}

// Recover from an earlier run that was killed before it could restore.
restore();

const hidden = fs.readdirSync(root).filter(isPrivateEnvFile);
for (const name of hidden) fs.renameSync(path.join(root, name), path.join(root, name + SUFFIX));
if (hidden.length) console.log(`[cf-build] Set aside during build: ${hidden.join(", ")}`);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    restore();
    process.exit(130);
  });
}

let status = 1;
try {
  const result = spawnSync("npx", ["opennextjs-cloudflare", "build"], {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  status = result.status ?? 1;
} finally {
  restore();
  if (hidden.length) console.log("[cf-build] Restored local env files.");
}
process.exit(status);
