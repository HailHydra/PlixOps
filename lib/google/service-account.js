import fs from "node:fs/promises";
import path from "node:path";

/**
 * Loads the Google service-account key used for Gmail, Sheets and Drive.
 *
 * Production (Cloudflare Workers) has no filesystem, so the key must come from
 * the GOOGLE_SERVICE_ACCOUNT_JSON secret (the whole JSON file as one string).
 * Local development may instead point GOOGLE_SERVICE_ACCOUNT_FILE at the file,
 * defaulting to credentials/google-service-account.json.
 *
 * Returns the parsed key plus `_source` ("env_json" | "file"), or null.
 */
export async function loadServiceAccountKey() {
  const inlineJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (inlineJson) {
    try {
      const parsed = JSON.parse(inlineJson);
      if (typeof parsed.private_key === "string") {
        parsed.private_key = parsed.private_key.replace(/\\n/g, "\n");
      }
      return { ...parsed, _source: "env_json" };
    } catch (error) {
      console.error("[Google] GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON:", error.message);
      return null;
    }
  }

  const filePath = process.env.GOOGLE_SERVICE_ACCOUNT_FILE ||
    path.join(process.cwd(), "credentials", "google-service-account.json");
  try {
    const parsed = JSON.parse(await fs.readFile(/* turbopackIgnore: true */ filePath, "utf8"));
    return { ...parsed, _source: "file" };
  } catch {
    return null;
  }
}
