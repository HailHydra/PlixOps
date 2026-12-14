import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export const VIDEO_ARCHIVE_RETENTION_DAYS = 15;
const DEFAULT_OAUTH_CLIENT_FILE = path.join(process.cwd(), "credentials", "google-oauth-client.json");
const DEFAULT_OAUTH_TOKEN_FILE = path.join(process.cwd(), "credentials", "google-drive-token.json");
const DEFAULT_OAUTH_STATUS_FILE = path.join(process.cwd(), "credentials", "google-drive-status.json");
const DRIVE_FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";

const SENSITIVE_FIELD_PATTERN = /(authorization|client[_-]?secret|access[_-]?token|refresh[_-]?token|session|cookie|\bcode\b)/i;

function redactSensitive(value) {
  if (typeof value !== "string") return value;
  return value
    .replace(/(access_token|refresh_token|client_secret|code)=([^&\s]+)/gi, "$1=[REDACTED]")
    .replace(/Bearer\s+[A-Za-z0-9._~+\/-]+=*/gi, "Bearer [REDACTED]");
}

function sanitizedContext(context = {}) {
  return Object.fromEntries(
    Object.entries(context)
      .filter(([key]) => !SENSITIVE_FIELD_PATTERN.test(key))
      .map(([key, value]) => [key, typeof value === "string" ? redactSensitive(value) : value])
  );
}

export function logDriveDiagnostic(operation, error, context = {}) {
  const cause = error?.cause;
  console.error("[Google Drive Integration]", {
    operation,
    error: {
      name: error?.name || "Error",
      code: error?.code || cause?.code || "UNKNOWN",
      message: redactSensitive(error?.message || "Unknown Google Drive error"),
      cause: cause ? {
        name: cause.name || "Error",
        code: cause.code || null,
        message: redactSensitive(cause.message || String(cause)),
      } : null,
      stack: redactSensitive(error?.stack || ""),
    },
    context: sanitizedContext(context),
  });
}

class DriveIntegrationError extends Error {
  constructor(code, message, options = {}) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = "DriveIntegrationError";
    this.code = code;
    this.status = options.status;
    this.operation = options.operation;
  }
}

async function googleFetch(operation, url, options) {
  try {
    return await fetch(url, options);
  } catch (cause) {
    const endpoint = (() => {
      try { return new URL(url).hostname; } catch (_) { return "Google API"; }
    })();
    const error = new DriveIntegrationError(
      "GOOGLE_NETWORK_ERROR",
      `${operation} could not reach ${endpoint}. Check outbound HTTPS access for the Node.js server process.`,
      { cause, operation }
    );
    logDriveDiagnostic(operation, error, { endpoint });
    throw error;
  }
}

function base64Url(value) {
  return Buffer.from(value).toString("base64url");
}

async function loadServiceAccountKey() {
  const inlineJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (inlineJson) {
    try {
      const parsed = JSON.parse(inlineJson);
      if (typeof parsed.private_key === "string") {
        parsed.private_key = parsed.private_key.replace(/\\n/g, "\n");
      }
      return { ...parsed, _source: "env_json" };
    } catch (error) {
      logDriveDiagnostic("load_service_account_json", error);
      return null;
    }
  }

  const filePath = process.env.GOOGLE_SERVICE_ACCOUNT_FILE ||
    path.join(process.cwd(), "credentials", "google-service-account.json");
  try {
    const parsed = JSON.parse(await fs.readFile(/* turbopackIgnore: true */ filePath, "utf8"));
    return { ...parsed, _source: "file" };
  } catch (_) {
    return null;
  }
}

async function readJsonCredential(filePath) {
  try {
    return JSON.parse(await fs.readFile(/* turbopackIgnore: true */ filePath, "utf8"));
  } catch (_) {
    return null;
  }
}

async function writeJsonCredential(filePath, value) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const temporaryFile = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(temporaryFile, JSON.stringify(value, null, 2), { encoding: "utf8", mode: 0o600 });
  await fs.rename(temporaryFile, filePath);
}

export async function getDriveOAuthClient() {
  const clientFile = process.env.GOOGLE_DRIVE_OAUTH_CLIENT_FILE || DEFAULT_OAUTH_CLIENT_FILE;
  const stored = await readJsonCredential(clientFile);
  const client = stored?.web || stored?.installed || stored;
  const clientId = process.env.GOOGLE_DRIVE_CLIENT_ID || client?.client_id;
  const clientSecret = process.env.GOOGLE_DRIVE_CLIENT_SECRET || client?.client_secret;
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    authUri: client?.auth_uri || "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUri: client?.token_uri || "https://oauth2.googleapis.com/token",
    redirectUris: (client?.redirect_uris || []).filter(Boolean),
  };
}

async function getStoredOAuthToken() {
  if (process.env.GOOGLE_DRIVE_REFRESH_TOKEN) {
    return { refresh_token: process.env.GOOGLE_DRIVE_REFRESH_TOKEN, source: "environment" };
  }
  const tokenFile = process.env.GOOGLE_DRIVE_OAUTH_TOKEN_FILE || DEFAULT_OAUTH_TOKEN_FILE;
  const stored = await readJsonCredential(tokenFile);
  return stored?.refresh_token ? { ...stored, source: "file" } : null;
}

export async function markDriveIntegrationState(status, details = {}) {
  const allowed = new Set(["not_connected", "connecting", "connected", "authorization_failed"]);
  if (!allowed.has(status)) throw new Error(`Unsupported Google Drive integration state: ${status}`);
  const statusFile = process.env.GOOGLE_DRIVE_OAUTH_STATUS_FILE || DEFAULT_OAUTH_STATUS_FILE;
  await writeJsonCredential(statusFile, {
    status,
    code: details.code || null,
    message: details.message ? redactSensitive(details.message) : null,
    updatedAt: new Date().toISOString(),
  });
}

export async function getDriveIntegrationStatus() {
  const [serviceAccount, client, token, savedStatus] = await Promise.all([
    loadServiceAccountKey(),
    getDriveOAuthClient(),
    getStoredOAuthToken(),
    readJsonCredential(process.env.GOOGLE_DRIVE_OAUTH_STATUS_FILE || DEFAULT_OAUTH_STATUS_FILE),
  ]);
  const serviceAccountConfigured = Boolean(serviceAccount?.client_email && serviceAccount?.private_key);
  const oauthConnected = Boolean(client && token?.refresh_token);
  const connected = oauthConnected || serviceAccountConfigured;
  return {
    status: connected ? "connected" : (savedStatus?.status || "not_connected"),
    connected,
    authMode: oauthConnected ? "oauth" : (serviceAccountConfigured ? "service_account" : null),
    serviceAccountEmail: serviceAccountConfigured ? serviceAccount.client_email : null,
    clientConfigured: oauthConnected || serviceAccountConfigured || Boolean(client),
    tokenStored: oauthConnected || serviceAccountConfigured,
    tokenSource: oauthConnected
      ? (token?.source || "file")
      : (serviceAccountConfigured
          ? (serviceAccount._source === "env_json" ? "service_account_env" : "service_account_file")
          : null),
    authorizedAt: token?.saved_at || (connected ? savedStatus?.updatedAt : null) || null,
    lastError: !connected && savedStatus?.status === "authorization_failed"
      ? { code: savedStatus.code || "GOOGLE_AUTHORIZATION_FAILED", message: savedStatus.message || "Google authorization failed." }
      : null,
  };
}

export async function saveDriveOAuthToken(token) {
  const tokenFile = process.env.GOOGLE_DRIVE_OAUTH_TOKEN_FILE || DEFAULT_OAUTH_TOKEN_FILE;
  const existing = await readJsonCredential(tokenFile);
  const refreshToken = token?.refresh_token || existing?.refresh_token;
  if (!refreshToken) {
    throw new DriveIntegrationError(
      "GOOGLE_REFRESH_TOKEN_MISSING",
      "Google did not return a refresh token. Reconnect with consent enabled and remove the app from your Google account permissions before retrying if necessary."
    );
  }
  await writeJsonCredential(tokenFile, {
    refresh_token: refreshToken,
    scope: token.scope,
    token_type: token.token_type,
    saved_at: new Date().toISOString(),
  });
  await markDriveIntegrationState("connected");
}

export async function exchangeDriveAuthorizationCode(code, redirectUri) {
  if (!code) throw new DriveIntegrationError("GOOGLE_AUTH_CODE_MISSING", "Google did not return an authorization code.");
  const client = await getDriveOAuthClient();
  if (!client) {
    throw new DriveIntegrationError("GOOGLE_CLIENT_NOT_CONFIGURED", "Google Drive OAuth client credentials are not installed.");
  }
  if (!redirectUri || !URL.canParse(redirectUri)) {
    throw new DriveIntegrationError("GOOGLE_REDIRECT_URI_INVALID", "The Google Drive OAuth redirect URI is invalid.");
  }
  if (client.redirectUris.length && !client.redirectUris.includes(redirectUri)) {
    throw new DriveIntegrationError(
      "GOOGLE_REDIRECT_URI_MISMATCH",
      `The callback URI does not match the OAuth client configuration. Register ${redirectUri} exactly in Google Cloud.`
    );
  }

  const response = await googleFetch("oauth_code_exchange", client.tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: client.clientId,
      client_secret: client.clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  const token = await response.json().catch(() => ({}));
  if (!response.ok) {
    const googleCode = token.error || `HTTP_${response.status}`;
    const messages = {
      invalid_grant: "The Google authorization code was expired, already used, or issued for a different redirect URI. Start Connect Google Drive again.",
      invalid_client: "Google rejected the OAuth client ID or client secret. Install the correct client JSON and retry.",
      redirect_uri_mismatch: `Google rejected the callback URI. Register ${redirectUri} exactly in Google Cloud.`,
    };
    const exchangeError = new DriveIntegrationError(
      `GOOGLE_OAUTH_${String(googleCode).toUpperCase()}`,
      messages[googleCode] || "Google rejected the OAuth token exchange. Start the authorization flow again.",
      { status: response.status, operation: "oauth_code_exchange" }
    );
    logDriveDiagnostic("oauth_code_exchange", exchangeError, { httpStatus: response.status, googleCode });
    throw exchangeError;
  }
  if (!token.access_token) {
    throw new DriveIntegrationError("GOOGLE_ACCESS_TOKEN_MISSING", "Google returned an incomplete OAuth token response.");
  }
  await saveDriveOAuthToken(token);
  return { stored: true, scope: token.scope || null, refreshTokenReceived: Boolean(token.refresh_token) };
}

async function getServiceAccountToken() {
  const serviceAccount = await loadServiceAccountKey();
  if (!serviceAccount?.client_email || !serviceAccount?.private_key) return null;

  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: serviceAccount.client_email,
    scope: "https://www.googleapis.com/auth/drive",
    aud: "https://oauth2.googleapis.com/token",
    exp: now + 3600,
    iat: now,
  };
  if (process.env.GOOGLE_DELEGATED_USER) claims.sub = process.env.GOOGLE_DELEGATED_USER;

  const signatureInput = `${base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${base64Url(JSON.stringify(claims))}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(signatureInput);
  const assertion = `${signatureInput}.${signer.sign(serviceAccount.private_key, "base64url")}`;
  const response = await googleFetch("service_account_token_exchange", "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new DriveIntegrationError(
      "GOOGLE_SERVICE_ACCOUNT_REJECTED",
      data.error_description || data.error || "Google rejected service-account authentication.",
      { status: response.status, operation: "service_account_token_exchange" }
    );
    logDriveDiagnostic("service_account_token_exchange", error, { httpStatus: response.status });
    throw error;
  }
  return data.access_token;
}

async function getOAuthToken() {
  const client = await getDriveOAuthClient();
  const storedToken = await getStoredOAuthToken();
  if (!client || !storedToken?.refresh_token) return null;

  const response = await googleFetch("oauth_refresh", client.tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: client.clientId,
      client_secret: client.clientSecret,
      refresh_token: storedToken.refresh_token,
      grant_type: "refresh_token",
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const googleCode = data.error || `HTTP_${response.status}`;
    const message = googleCode === "invalid_grant"
      ? "The stored Google Drive authorization is no longer valid. Reconnect Google Drive as an administrator."
      : "Google rejected the stored Drive authorization. Reconnect Google Drive and retry.";
    const error = new DriveIntegrationError(
      `GOOGLE_REFRESH_${String(googleCode).toUpperCase()}`,
      message,
      { status: response.status, operation: "oauth_refresh" }
    );
    logDriveDiagnostic("oauth_refresh", error, { httpStatus: response.status, googleCode });
    throw error;
  }
  if (!data.access_token) throw new DriveIntegrationError("GOOGLE_ACCESS_TOKEN_MISSING", "Google returned an incomplete refresh response.");
  return data.access_token;
}

export async function getDriveAccessToken() {
  return await getOAuthToken() || await getServiceAccountToken();
}

function extractDriveFolderId(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  return raw.match(/\/folders\/([a-zA-Z0-9_-]+)/)?.[1] ||
    raw.match(/[?&]id=([a-zA-Z0-9_-]+)/)?.[1] ||
    raw;
}

export function getVideoArchiveFolderId() {
  return extractDriveFolderId(process.env.GOOGLE_DRIVE_VIDEO_ARCHIVE_FOLDER_ID);
}

export function getFinalVideoArchiveFolderId() {
  return extractDriveFolderId(
    process.env.GOOGLE_DRIVE_FINAL_VIDEO_FOLDER_ID || process.env.GOOGLE_DRIVE_VIDEO_ARCHIVE_FOLDER_ID
  );
}

function safeFileName(value) {
  return String(value || "video")
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

function archiveName({ taskId, version, originalName, extension = "mp4" }) {
  const original = safeFileName(originalName || `video.${extension}`);
  const hasExtension = /\.[a-z0-9]{2,5}$/i.test(original);
  return safeFileName(`${taskId}_v${version}_${original}${hasExtension ? "" : `.${extension}`}`);
}

async function driveJson(url, { accessToken, method = "GET", body } = {}) {
  const response = await googleFetch("drive_json_request", url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = response.status === 204 ? null : await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new DriveIntegrationError(
      "GOOGLE_DRIVE_REQUEST_REJECTED",
      data?.error?.message || `Google Drive request failed (${response.status}).`,
      { status: response.status, operation: "drive_json_request" }
    );
    logDriveDiagnostic("drive_json_request", error, { httpStatus: response.status, method });
    throw error;
  }
  return data;
}

export async function verifyDriveDestinationFolder() {
  const accessToken = await getDriveAccessToken();
  if (!accessToken) {
    throw new DriveIntegrationError("GOOGLE_NOT_CONNECTED", "Google Drive is not connected.");
  }
  const folderId = getVideoArchiveFolderId();
  if (!folderId) {
    throw new DriveIntegrationError(
      "GOOGLE_ARCHIVE_FOLDER_NOT_CONFIGURED",
      "Set GOOGLE_DRIVE_VIDEO_ARCHIVE_FOLDER_ID in .env to verify the Drive destination folder."
    );
  }
  const folder = await driveJson(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}?supportsAllDrives=true&fields=id,name,mimeType,trashed,capabilities(canAddChildren)`,
    { accessToken }
  );
  if (folder.mimeType !== DRIVE_FOLDER_MIME_TYPE || folder.trashed) {
    throw new DriveIntegrationError("GOOGLE_ARCHIVE_FOLDER_INVALID", "The configured Drive destination is missing, trashed, or not a folder.");
  }
  if (folder.capabilities?.canAddChildren === false) {
    throw new DriveIntegrationError("GOOGLE_ARCHIVE_FOLDER_READ_ONLY", "The connected Google account cannot add files to the configured Drive folder.");
  }
  return {
    id: folder.id,
    name: folder.name,
    canAddFiles: folder.capabilities?.canAddChildren !== false,
    webViewLink: `https://drive.google.com/drive/folders/${folder.id}`,
  };
}

/**
 * Copies an uploaded review video into the Drive archive folder.
 * `openSource` returns { body, size } (a stream) and is only called once Drive
 * is ready, so nothing is read from storage when Drive isn't configured.
 */
export async function archiveUploadedVideo({ taskId, taskTitle, version, asset, openSource }) {
  const folderId = getVideoArchiveFolderId();
  const now = new Date().toISOString();

  if (!folderId) {
    return {
      status: "pending_configuration",
      folderId: null,
      lastAttemptAt: now,
      error: "GOOGLE_DRIVE_VIDEO_ARCHIVE_FOLDER_ID is not configured in .env.",
    };
  }

  try {
    const accessToken = await getDriveAccessToken();
    if (!accessToken) {
      return {
        status: "pending_configuration",
        folderId,
        lastAttemptAt: now,
        error: "Google Drive credentials are not configured on the application server.",
      };
    }
    const fileName = archiveName({
      taskId,
      version,
      originalName: asset.name,
      extension: asset.key?.split(".").pop() || "mp4",
    });
    const metadata = {
      name: fileName,
      parents: [folderId],
      description: `Plix Ops video iteration ${version} for ${taskId}: ${taskTitle || "Untitled task"}`,
      appProperties: {
        plixTaskId: String(taskId),
        plixVersion: String(version),
        plixArchive: "video-iteration",
      },
    };
    const initiate = await googleFetch(
      "drive_resumable_upload_start",
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,webViewLink,createdTime",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": asset.type || "video/mp4",
          "X-Upload-Content-Length": String(asset.size),
        },
        body: JSON.stringify(metadata),
      }
    );
    if (!initiate.ok) {
      const data = await initiate.json().catch(() => ({}));
      throw new DriveIntegrationError(
        "GOOGLE_UPLOAD_START_REJECTED",
        data.error?.message || `Could not start Drive upload (${initiate.status}).`,
        { status: initiate.status, operation: "drive_resumable_upload_start" }
      );
    }
    const uploadUrl = initiate.headers.get("location");
    if (!uploadUrl) throw new Error("Google Drive did not return a resumable upload URL.");

    const source = await openSource();
    const upload = await googleFetch("drive_resumable_upload_bytes", uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": asset.type || "video/mp4",
        "Content-Length": String(source.size || asset.size),
      },
      body: source.body,
      duplex: "half", // stream the body instead of buffering the whole video
    });
    const file = await upload.json().catch(() => ({}));
    if (!upload.ok) {
      throw new DriveIntegrationError(
        "GOOGLE_UPLOAD_BYTES_REJECTED",
        file.error?.message || `Drive upload failed (${upload.status}).`,
        { status: upload.status, operation: "drive_resumable_upload_bytes" }
      );
    }

    return {
      status: "archived",
      fileId: file.id,
      fileName: file.name || fileName,
      webViewLink: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
      folderId,
      archivedAt: now,
      lastAccessedAt: now,
    };
  } catch (error) {
    logDriveDiagnostic(error.operation || "archive_uploaded_video", error, { taskId, version });
    return {
      status: "pending_retry",
      folderId,
      lastAttemptAt: now,
      error: error.message || "Google Drive archival failed.",
    };
  }
}

function driveFileIdFromUrl(value) {
  const url = String(value || "");
  return url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/)?.[1] ||
    url.match(/[?&]id=([a-zA-Z0-9_-]+)/)?.[1] ||
    null;
}

function driveFolderIdFromUrl(value) {
  const url = String(value || "").trim();
  if (!url || /\/file\/d\/[a-zA-Z0-9_-]+/.test(url)) return null;
  return url.match(/\/folders\/([a-zA-Z0-9_-]+)/)?.[1] ||
    url.match(/[?&]id=([a-zA-Z0-9_-]+)/)?.[1] ||
    null;
}

async function createDriveFolder({ accessToken, name, parentId, description, appProperties }) {
  return driveJson(
    "https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id,name,webViewLink,createdTime",
    {
      accessToken,
      method: "POST",
      body: {
        name,
        mimeType: DRIVE_FOLDER_MIME_TYPE,
        parents: [parentId],
        ...(description ? { description } : {}),
        ...(appProperties ? { appProperties } : {}),
      },
    }
  );
}

async function copyDriveFolderContents({ accessToken, sourceFolderId, targetFolderId }) {
  let pageToken = "";
  let copiedFileCount = 0;

  do {
    const params = new URLSearchParams({
      q: `'${sourceFolderId}' in parents and trashed = false`,
      fields: "nextPageToken,files(id,name,mimeType,shortcutDetails(targetId,targetMimeType))",
      pageSize: "100",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
      ...(pageToken ? { pageToken } : {}),
    });
    const listing = await driveJson(`https://www.googleapis.com/drive/v3/files?${params}`, { accessToken });

    for (const item of listing.files || []) {
      const targetId = item.mimeType === "application/vnd.google-apps.shortcut"
        ? item.shortcutDetails?.targetId
        : item.id;
      const targetMimeType = item.mimeType === "application/vnd.google-apps.shortcut"
        ? item.shortcutDetails?.targetMimeType
        : item.mimeType;

      if (!targetId) continue;

      if (targetMimeType === DRIVE_FOLDER_MIME_TYPE) {
        const subfolder = await createDriveFolder({
          accessToken,
          name: item.name,
          parentId: targetFolderId,
        });
        copiedFileCount += await copyDriveFolderContents({
          accessToken,
          sourceFolderId: targetId,
          targetFolderId: subfolder.id,
        });
      } else {
        await driveJson(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(targetId)}/copy?supportsAllDrives=true&fields=id,name`,
          {
            accessToken,
            method: "POST",
            body: {
              name: item.name,
              parents: [targetFolderId],
            },
          }
        );
        copiedFileCount += 1;
      }
    }

    pageToken = listing.nextPageToken || "";
  } while (pageToken);

  return copiedFileCount;
}

export async function archiveApprovedFinalVideo({ taskId, taskTitle, videoUrl }) {
  const finalParentFolderId = getFinalVideoArchiveFolderId();
  const sourceFolderId = driveFolderIdFromUrl(videoUrl);
  const now = new Date().toISOString();
  if (!finalParentFolderId) {
    return {
      status: "pending_configuration",
      folderId: null,
      sourceUrl: videoUrl,
      sourceFolderId,
      error: "GOOGLE_DRIVE_FINAL_VIDEO_FOLDER_ID (or GOOGLE_DRIVE_VIDEO_ARCHIVE_FOLDER_ID) is not configured in .env.",
    };
  }
  if (!sourceFolderId) {
    return {
      status: "invalid_source",
      folderId: finalParentFolderId,
      sourceUrl: videoUrl,
      error: "Paste a Google Drive folder link, not a single file link.",
    };
  }

  try {
    const accessToken = await getDriveAccessToken();
    if (!accessToken) {
      return {
        status: "pending_configuration",
        folderId: finalParentFolderId,
        sourceUrl: videoUrl,
        sourceFolderId,
        error: "Google Drive is not connected.",
      };
    }

    const sourceFolder = await driveJson(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(sourceFolderId)}?supportsAllDrives=true&fields=id,name,mimeType,trashed`,
      { accessToken }
    );
    if (sourceFolder.mimeType !== DRIVE_FOLDER_MIME_TYPE || sourceFolder.trashed) {
      return {
        status: "invalid_source",
        folderId: finalParentFolderId,
        sourceUrl: videoUrl,
        sourceFolderId,
        error: "The pasted Google Drive link must point to an active folder, not a file.",
      };
    }

    const search = new URLSearchParams({
      q: `'${finalParentFolderId}' in parents and trashed = false and mimeType = '${DRIVE_FOLDER_MIME_TYPE}' and appProperties has { key='plixTaskId' and value='${String(taskId).replace(/'/g, "\\'")}' } and appProperties has { key='plixArchive' and value='permanent-approved-final' }`,
      fields: "files(id,name,webViewLink,createdTime)",
      spaces: "drive",
      pageSize: "1",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
    });
    const existing = await driveJson(`https://www.googleapis.com/drive/v3/files?${search}`, { accessToken });
    if (existing.files?.[0]) {
      const folder = existing.files[0];
      return {
        status: "archived",
        fileId: folder.id,
        fileName: folder.name,
        webViewLink: folder.webViewLink || `https://drive.google.com/drive/folders/${folder.id}`,
        folderId: folder.id,
        parentFolderId: finalParentFolderId,
        sourceUrl: videoUrl,
        sourceFolderId,
        archivedAt: folder.createdTime || now,
        preserveForever: true,
      };
    }

    const folderName = safeFileName(`${taskId}_FINAL_${sourceFolder.name || taskTitle || "approved-folder"}`);
    const destFolder = await createDriveFolder({
      accessToken,
      name: folderName,
      parentId: finalParentFolderId,
      description: `Permanent Brand-approved final folder for ${taskId}: ${taskTitle || "Untitled task"}`,
      appProperties: {
        plixTaskId: String(taskId),
        plixArchive: "permanent-approved-final",
        plixRetention: "forever",
      },
    });

    const copiedFileCount = await copyDriveFolderContents({
      accessToken,
      sourceFolderId,
      targetFolderId: destFolder.id,
    });

    const folderLink = destFolder.webViewLink || `https://drive.google.com/drive/folders/${destFolder.id}`;
    return {
      status: "archived",
      fileId: destFolder.id,
      fileName: destFolder.name || folderName,
      webViewLink: folderLink,
      folderId: destFolder.id,
      parentFolderId: finalParentFolderId,
      sourceUrl: videoUrl,
      sourceFolderId,
      copiedFileCount,
      archivedAt: now,
      preserveForever: true,
    };
  } catch (error) {
    logDriveDiagnostic(error.operation || "archive_approved_final_video", error, { taskId });
    return {
      status: "archive_failed",
      folderId: finalParentFolderId,
      sourceUrl: videoUrl,
      sourceFolderId,
      error: error.message || "Could not extract the approved final folder into the permanent Drive folder.",
    };
  }
}

export async function archiveLinkedVideo({ taskId, taskTitle, version, videoUrl }) {
  const sourceFileId = driveFileIdFromUrl(videoUrl);
  const now = new Date().toISOString();
  if (!sourceFileId) {
    return {
      status: "external_link",
      sourceUrl: videoUrl,
      lastAccessedAt: now,
      note: "This non-Drive link remains at its external source.",
    };
  }

  const folderId = getVideoArchiveFolderId();
  if (!folderId) {
    return {
      status: "pending_configuration",
      folderId: null,
      sourceUrl: videoUrl,
      sourceFileId,
      lastAttemptAt: now,
      error: "GOOGLE_DRIVE_VIDEO_ARCHIVE_FOLDER_ID is not configured in .env.",
    };
  }

  try {
    const accessToken = await getDriveAccessToken();
    if (!accessToken) {
      return {
        status: "pending_configuration",
        folderId,
        sourceUrl: videoUrl,
        sourceFileId,
        lastAttemptAt: now,
        error: "Google Drive credentials are not configured on the application server.",
      };
    }
    const file = await driveJson(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(sourceFileId)}/copy?supportsAllDrives=true&fields=id,name,webViewLink,createdTime`,
      {
        accessToken,
        method: "POST",
        body: {
          name: archiveName({ taskId, version, originalName: `${safeFileName(taskTitle)}.mp4` }),
          parents: [folderId],
          description: `Plix Ops linked video iteration ${version} for ${taskId}: ${taskTitle || "Untitled task"}`,
          appProperties: {
            plixTaskId: String(taskId),
            plixVersion: String(version),
            plixArchive: "video-iteration",
          },
        },
      }
    );
    return {
      status: "archived",
      fileId: file.id,
      fileName: file.name,
      webViewLink: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
      folderId,
      sourceUrl: videoUrl,
      archivedAt: now,
      lastAccessedAt: now,
    };
  } catch (error) {
    logDriveDiagnostic(error.operation || "archive_linked_video", error, { taskId, version });
    return {
      status: "pending_retry",
      folderId,
      sourceUrl: videoUrl,
      sourceFileId,
      lastAttemptAt: now,
      error: error.message || "Could not copy the linked Drive video into the archive.",
    };
  }
}

export async function trashArchivedVideo(fileId) {
  const accessToken = await getDriveAccessToken();
  if (!accessToken) throw new Error("Google Drive credentials are not configured.");
  return driveJson(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=id,trashed`,
    { accessToken, method: "PATCH", body: { trashed: true } }
  );
}
