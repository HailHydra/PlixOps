import { AwsClient } from "aws4fetch";

/**
 * Minimal Cloudflare R2 client over its S3-compatible API. Uses fetch + Web
 * Crypto (via aws4fetch), so it runs the same on Node and Cloudflare Workers.
 *
 * Env: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET.
 */

// Accepts the bare 32-character account ID, or a pasted dashboard / R2 endpoint
// URL that contains it (e.g. https://dash.cloudflare.com/<id>).
function parseAccountId(value) {
  const raw = String(value || "").trim();
  return raw.match(/[0-9a-f]{32}/i)?.[0].toLowerCase() || "";
}

function config() {
  const accountId = parseAccountId(process.env.R2_ACCOUNT_ID);
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET;
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null;
  return { accountId, accessKeyId, secretAccessKey, bucket };
}

export function isR2Configured() {
  return Boolean(config());
}

let client = null;
function r2() {
  const cfg = config();
  if (!cfg) {
    throw Object.assign(
      new Error("Video storage is not configured. Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET."),
      { status: 503 }
    );
  }
  if (!client) {
    client = {
      cfg,
      aws: new AwsClient({
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
        service: "s3",
        region: "auto",
      }),
    };
  }
  return client;
}

function objectUrl(key) {
  const { cfg } = r2();
  return new URL(`https://${cfg.accountId}.r2.cloudflarestorage.com/${cfg.bucket}/${encodeURIComponent(key)}`);
}

/** Presigned URL the browser can use directly (PUT to upload, GET to play). */
export async function presignR2Url(key, { method = "GET", expiresIn = 3600 } = {}) {
  const url = objectUrl(key);
  url.searchParams.set("X-Amz-Expires", String(expiresIn));
  const signed = await r2().aws.sign(new Request(url, { method }), { aws: { signQuery: true } });
  return signed.url;
}

export async function headR2Object(key) {
  const response = await r2().aws.fetch(objectUrl(key), { method: "HEAD" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`R2 HEAD failed (${response.status}).`);
  return {
    size: Number(response.headers.get("content-length") || 0),
    type: response.headers.get("content-type") || "",
  };
}

/** Streams an object's body; nothing is buffered in memory. */
export async function getR2Object(key) {
  const response = await r2().aws.fetch(objectUrl(key));
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`R2 GET failed (${response.status}).`);
  return {
    body: response.body,
    size: Number(response.headers.get("content-length") || 0),
    type: response.headers.get("content-type") || "",
  };
}

export async function deleteR2Object(key) {
  const response = await r2().aws.fetch(objectUrl(key), { method: "DELETE" });
  if (!response.ok && response.status !== 404) throw new Error(`R2 DELETE failed (${response.status}).`);
}
