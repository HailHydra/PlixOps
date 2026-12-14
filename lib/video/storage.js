import { MAX_REVIEW_VIDEO_BYTES, MAX_REVIEW_VIDEO_MB } from "./constants";
import { deleteR2Object, getR2Object, headR2Object, presignR2Url } from "./r2";

/**
 * Review videos live in Cloudflare R2. The browser uploads straight to R2 with
 * a short-lived presigned URL (the app server never holds the bytes), and
 * playback redirects to a presigned GET so R2 serves range requests directly.
 */

const SAFE_KEY = /^[a-f0-9-]{36}\.(mp4|webm|mov)$/;
const EXTENSIONS = { "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };
const UPLOAD_URL_TTL_SECONDS = 15 * 60;
const PLAYBACK_URL_TTL_SECONDS = 60 * 60;

function assertKey(key) {
  if (!SAFE_KEY.test(String(key || ""))) {
    throw Object.assign(new Error("Invalid video key"), { status: 400 });
  }
}

function tooLarge() {
  return Object.assign(new Error(`Video files must be ${MAX_REVIEW_VIDEO_MB} MB or smaller.`), { status: 413 });
}

/** Step 1: validate the file the browser wants to upload and hand back a presigned PUT URL. */
export async function createReviewUpload({ type, size }) {
  const contentType = String(type || "").toLowerCase();
  if (!EXTENSIONS[contentType]) {
    throw Object.assign(new Error("Upload an MP4, MOV or WebM video."), { status: 415 });
  }
  if (!(Number(size) > 0)) {
    throw Object.assign(new Error("Choose a non-empty video file."), { status: 400 });
  }
  if (Number(size) > MAX_REVIEW_VIDEO_BYTES) throw tooLarge();

  const key = `${crypto.randomUUID()}.${EXTENSIONS[contentType]}`;
  const uploadUrl = await presignR2Url(key, { method: "PUT", expiresIn: UPLOAD_URL_TTL_SECONDS });
  return { key, uploadUrl, contentType };
}

/** Step 2: after the browser's PUT, confirm the object exists and is within limits. */
export async function confirmReviewUpload({ key, name, type }) {
  assertKey(key);
  const head = await headR2Object(key);
  if (!head || head.size <= 0) {
    throw Object.assign(new Error("The video upload did not finish. Please try again."), { status: 400 });
  }
  // A presigned PUT cannot cap the body size, so enforce the limit after the fact.
  if (head.size > MAX_REVIEW_VIDEO_BYTES) {
    await deleteR2Object(key).catch(() => {});
    throw tooLarge();
  }
  return {
    key,
    storage: "r2",
    name: String(name || key).slice(0, 200),
    size: head.size,
    type: head.type || type || "video/mp4",
  };
}

/** Streams the video (for copying into the Drive archive). */
export async function openReviewVideo(asset) {
  assertKey(asset?.key);
  const object = await getR2Object(asset.key);
  if (!object) throw Object.assign(new Error("Video not found in storage."), { status: 404 });
  return object;
}

export async function getReviewVideoPlaybackUrl(asset) {
  assertKey(asset?.key);
  return presignR2Url(asset.key, { method: "GET", expiresIn: PLAYBACK_URL_TTL_SECONDS });
}

export async function deleteReviewVideo(asset) {
  assertKey(asset?.key);
  await deleteR2Object(asset.key);
}
