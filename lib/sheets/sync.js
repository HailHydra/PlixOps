import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { getState } from "@/lib/store/unified-store";

const DEFAULT_SYNC_TAB = "Plix Ops Live";

const HEADERS = [
  "Task ID",
  "Date",
  "Brief Type",
  "Category",
  "Type of Edit",
  "Product Name",
  "Reference",
  "Hook Name",
  "Brand Comments",
  "Script Link",
  "Brand Team Comment",
  "Priority",
  "Script Status",
  "Editor",
  "Status",
  "Drive Link",
  "Live",
];

let writeQueue = Promise.resolve();

function extractSpreadsheetId(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  return raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/)?.[1] || raw;
}

export function getSyncTabName() {
  const configured = String(process.env.GOOGLE_SHEETS_SYNC_TAB_NAME || "").trim();
  return configured || DEFAULT_SYNC_TAB;
}

async function loadServiceAccountKey() {
  const inlineJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (inlineJson) {
    try {
      const parsed = JSON.parse(inlineJson);
      if (typeof parsed.private_key === "string") {
        parsed.private_key = parsed.private_key.replace(/\\n/g, "\n");
      }
      return parsed;
    } catch {
      return null;
    }
  }

  const filePath = process.env.GOOGLE_SERVICE_ACCOUNT_FILE ||
    path.join(process.cwd(), "credentials", "google-service-account.json");
  try {
    return JSON.parse(await fs.readFile(/* turbopackIgnore: true */ filePath, "utf8"));
  } catch {
    return null;
  }
}

async function getSheetsAccessToken() {
  const sa = await loadServiceAccountKey();
  if (!sa?.client_email || !sa?.private_key) return null;

  const now = Math.floor(Date.now() / 1000);
  const b64 = (v) => Buffer.from(v).toString("base64url");
  const sigInput = `${b64(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token",
    exp: now + 3600,
    iat: now,
  }))}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(sigInput);
  const assertion = `${sigInput}.${signer.sign(sa.private_key, "base64url")}`;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || "Sheets auth failed");
  }
  return data.access_token;
}

async function sheetsFetch(url, accessToken, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error?.message || `Google Sheets API error (${res.status})`);
  }
  return data;
}

const BORDER_STYLE = {
  style: "SOLID",
  width: 1,
  color: { red: 0.72, green: 0.76, blue: 0.73 },
};

const SHEET_DROPDOWNS = [
  { colIndex: 2, values: ["video", "ai", "joyun", "b2g2"] }, // Brief Type (C)
  { colIndex: 3, values: ["Skin", "Hair", "Nutra", "Joyun", "B2G2"] }, // Category (D)
  { colIndex: 11, values: ["P0", "P1", "P2", "R0"] }, // Priority (L)
  {
    colIndex: 12,
    values: [
      "Draft",
      "In Content Queue",
      "Changes Requested",
      "Pending Brand Approval",
      "Approved",
      "Skipped (Direct to Video)",
    ],
  }, // Script Status (M)
  { colIndex: 16, values: ["Live"] }, // Live (Q)
];

const DEFAULT_EDITOR_NAMES = [
  "Aman",
  "Pranav",
  "Sahil",
  "Atharva",
  "Omkar",
  "Piyush",
  "Paras",
  "Hannan",
  "Chirag",
  "Other (Video Editor)",
];

function hexToRgb(hex) {
  const clean = hex.replace("#", "");
  return {
    red: parseInt(clean.slice(0, 2), 16) / 255,
    green: parseInt(clean.slice(2, 4), 16) / 255,
    blue: parseInt(clean.slice(4, 6), 16) / 255,
  };
}

const SHEET_COLOR_RULES = [
  // Brief Type (C)
  { col: 2, value: "video", bg: "#e8f2f8", fg: "#3d6c89" },
  { col: 2, value: "ai", bg: "#f0eafa", fg: "#7557a5" },
  { col: 2, value: "joyun", bg: "#fae7e8", fg: "#ad4a52" },
  { col: 2, value: "b2g2", bg: "#e1f4e8", fg: "#25784d" },
  // Category (D)
  { col: 3, value: "Skin", bg: "#e2f4ef", fg: "#177c69" },
  { col: 3, value: "Hair", bg: "#e1f4e8", fg: "#25784d" },
  { col: 3, value: "Nutra", bg: "#fff1d8", fg: "#94670e" },
  { col: 3, value: "Joyun", bg: "#fae7e8", fg: "#ad4a52" },
  { col: 3, value: "B2G2", bg: "#e6eef8", fg: "#456f9f" },
  // Priority (L)
  { col: 11, value: "P0", bg: "#ffe3e2", fg: "#bc4d4c" },
  { col: 11, value: "P1", bg: "#fff0d2", fg: "#9a6a0b" },
  { col: 11, value: "P2", bg: "#e8edf2", fg: "#53616c" },
  { col: 11, value: "R0", bg: "#eee8f7", fg: "#76579d" },
  // Script Status (M)
  { col: 12, value: "Approved", bg: "#e1f4e8", fg: "#25784d" },
  { col: 12, value: "Skipped (Direct to Video)", bg: "#e1f4e8", fg: "#25784d" },
  { col: 12, value: "Pending Brand Approval", bg: "#fff1d8", fg: "#94670e" },
  { col: 12, value: "Changes Requested", bg: "#fae7e8", fg: "#ad4a52" },
  { col: 12, value: "In Content Queue", bg: "#e2f4ef", fg: "#177c69" },
  { col: 12, value: "Draft", bg: "#f1f3f1", fg: "#555b57" },
  // Live (Q)
  { col: 16, value: "Live", bg: "#e1f4e8", fg: "#25784d" },
];

function buildConditionalFormatRequests(sheetId) {
  return SHEET_COLOR_RULES.map((rule, index) => ({
    addConditionalFormatRule: {
      index,
      rule: {
        ranges: [
          {
            sheetId,
            startRowIndex: 1,
            endRowIndex: 500,
            startColumnIndex: rule.col,
            endColumnIndex: rule.col + 1,
          },
        ],
        booleanRule: {
          condition: {
            type: "TEXT_EQ",
            values: [{ userEnteredValue: rule.value }],
          },
          format: {
            backgroundColor: hexToRgb(rule.bg),
            textFormat: {
              foregroundColor: hexToRgb(rule.fg),
              bold: true,
            },
          },
        },
      },
    },
  }));
}

function buildDropdownRequests(sheetId, startRowIndex, endRowIndex, editorNames = []) {
  const specs = [
    ...SHEET_DROPDOWNS,
    ...(editorNames.length ? [{ colIndex: 13, values: editorNames }] : []), // Editor (N)
  ];
  return specs.map(({ colIndex, values }) => ({
    setDataValidation: {
      range: {
        sheetId,
        startRowIndex,
        endRowIndex,
        startColumnIndex: colIndex,
        endColumnIndex: colIndex + 1,
      },
      rule: {
        condition: {
          type: "ONE_OF_LIST",
          values: values.map((userEnteredValue) => ({ userEnteredValue })),
        },
        showCustomUi: true,
        strict: false,
      },
    },
  }));
}

async function formatHeaderRow(accessToken, spreadsheetId, sheetId) {
  await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        requests: [
          {
            updateSheetProperties: {
              properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
              fields: "gridProperties.frozenRowCount",
            },
          },
          {
            repeatCell: {
              range: {
                sheetId,
                startRowIndex: 0,
                endRowIndex: 1,
                startColumnIndex: 0,
                endColumnIndex: HEADERS.length,
              },
              cell: {
                userEnteredFormat: {
                  backgroundColor: { red: 0.08, green: 0.09, blue: 0.09 },
                  horizontalAlignment: "LEFT",
                  verticalAlignment: "MIDDLE",
                  wrapStrategy: "WRAP",
                  textFormat: {
                    foregroundColor: { red: 1, green: 1, blue: 1 },
                    bold: true,
                    fontSize: 10,
                  },
                },
              },
              fields: "userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment,wrapStrategy)",
            },
          },
          {
            updateBorders: {
              range: {
                sheetId,
                startRowIndex: 0,
                endRowIndex: 1,
                startColumnIndex: 0,
                endColumnIndex: HEADERS.length,
              },
              top: BORDER_STYLE,
              bottom: BORDER_STYLE,
              left: BORDER_STYLE,
              right: BORDER_STYLE,
              innerHorizontal: BORDER_STYLE,
              innerVertical: BORDER_STYLE,
            },
          },
          {
            autoResizeDimensions: {
              dimensions: {
                sheetId,
                dimension: "COLUMNS",
                startIndex: 0,
                endIndex: HEADERS.length,
              },
            },
          },
          ...buildConditionalFormatRequests(sheetId),
        ],
      }),
    }
  );
}

async function formatEntryRow(accessToken, spreadsheetId, sheetId, rowNum, editorNames = []) {
  const rowIndex = rowNum - 1;
  await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        requests: [
          {
            repeatCell: {
              range: {
                sheetId,
                startRowIndex: rowIndex,
                endRowIndex: rowIndex + 1,
                startColumnIndex: 0,
                endColumnIndex: HEADERS.length,
              },
              cell: {
                userEnteredFormat: {
                  backgroundColor: { red: 1, green: 1, blue: 1 },
                  verticalAlignment: "MIDDLE",
                  wrapStrategy: "WRAP",
                  textFormat: {
                    foregroundColor: { red: 0.09, green: 0.1, blue: 0.09 },
                    fontSize: 10,
                  },
                },
              },
              fields: "userEnteredFormat(backgroundColor,textFormat,verticalAlignment,wrapStrategy)",
            },
          },
          {
            updateBorders: {
              range: {
                sheetId,
                startRowIndex: rowIndex,
                endRowIndex: rowIndex + 1,
                startColumnIndex: 0,
                endColumnIndex: HEADERS.length,
              },
              top: BORDER_STYLE,
              bottom: BORDER_STYLE,
              left: BORDER_STYLE,
              right: BORDER_STYLE,
              innerHorizontal: BORDER_STYLE,
              innerVertical: BORDER_STYLE,
            },
          },
          ...buildDropdownRequests(sheetId, rowIndex, rowIndex + 1, editorNames),
        ],
      }),
    }
  );
}

async function ensureSyncTab(accessToken, spreadsheetId, tabName) {
  const meta = await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties(sheetId,title)`,
    accessToken
  );
  const existingSheet = (meta.sheets || []).find((s) => s.properties?.title === tabName);
  let sheetId = existingSheet?.properties?.sheetId;

  if (sheetId === undefined) {
    const created = await sheetsFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: "POST",
        body: JSON.stringify({
          requests: [{ addSheet: { properties: { title: tabName } } }],
        }),
      }
    );
    sheetId = created.replies?.[0]?.addSheet?.properties?.sheetId;
  }

  const headerCheck = await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${tabName}!A1:Q1`)}`,
    accessToken
  );
  if (!headerCheck.values?.[0]?.length) {
    await sheetsFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${tabName}!A1:Q1`)}?valueInputOption=USER_ENTERED`,
      accessToken,
      {
        method: "PUT",
        body: JSON.stringify({ values: [HEADERS] }),
      }
    );
    if (sheetId !== undefined) {
      await formatHeaderRow(accessToken, spreadsheetId, sheetId);
    }
  }

  return sheetId;
}

function formatDate(iso) {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "2-digit",
      year: "2-digit",
    }).format(new Date(iso));
  } catch {
    return String(iso).slice(0, 10);
  }
}

function scriptStatusLabel(task) {
  if (task.workflowType === "direct_to_video") return "Skipped (Direct to Video)";
  if (task.state === "draft") return "Draft";
  if (task.state === "social_research") return "In Content Queue";
  if (task.state === "script_changes_requested") return "Changes Requested";
  if (task.state === "script_approval_pending") return "Pending Brand Approval";
  return "Approved";
}

function latestBrandComment(task) {
  const versionComment = (task.versions || []).find((v) => String(v?.brandDecisionComment || "").trim())?.brandDecisionComment;
  if (versionComment) return versionComment.trim();

  const approvalComment = (task.approvals || []).find((a) => a.decidedBy && String(a.decisionComment || "").trim())?.decisionComment;
  if (approvalComment) return approvalComment.trim();

  return "";
}

function latestEditorComment(task) {
  const versionComment = (task.versions || []).find((v) => String(v?.comment || "").trim())?.comment;
  if (versionComment) return versionComment.trim();
  return "";
}

function toHyperlinkFormula(url, label) {
  const cleanUrl = String(url || "").trim();
  if (!/^https?:\/\//i.test(cleanUrl)) return cleanUrl;
  const escapedUrl = cleanUrl.replace(/"/g, '""');
  const escapedLabel = String(label || cleanUrl).replace(/"/g, '""');
  return `=HYPERLINK("${escapedUrl}", "${escapedLabel}")`;
}

function buildRow(task, users = []) {
  const editor = users.find((u) => u.id === task.editorId);
  const firstRefUrl = Array.isArray(task.references)
    ? task.references.map((r) => (typeof r === "string" ? r : (r.url || r.label || ""))).find((v) => /^https?:\/\//i.test(String(v || "").trim()))
    : "";
  const referenceCell = firstRefUrl
    ? toHyperlinkFormula(firstRefUrl, firstRefUrl)
    : (Array.isArray(task.references) && task.references.length
        ? task.references.map((r) => (typeof r === "string" ? r : (r.url || r.label || ""))).filter(Boolean).join(", ")
        : "");

  const scriptCell = task.scriptLink ? toHyperlinkFormula(task.scriptLink, "LINK") : "";
  const masterFolderLink = task.finalVideoUrl || task.finalVideoArchive?.webViewLink || "";
  const driveCell = masterFolderLink ? toHyperlinkFormula(masterFolderLink, masterFolderLink) : "";
  const liveCell = task.state === "published"
    ? (task.liveUrl ? toHyperlinkFormula(task.liveUrl, "Live") : "Live")
    : "";

  return [
    task.id || "",
    formatDate(task.brandBriefCreatedAt || task.createdAt || new Date().toISOString()),
    task.briefType || "video",
    task.category || "",
    task.contentType || "",
    task.product || "",
    referenceCell,
    task.hookName || task.title || "",
    task.summary || "",
    scriptCell,
    latestBrandComment(task),
    task.priority || "P1",
    scriptStatusLabel(task),
    editor?.name || "",
    latestEditorComment(task),
    driveCell,
    liveCell,
  ];
}

export async function syncTaskToSheet(task) {
  if (!task?.id) return { skipped: true, reason: "no_task" };
  const spreadsheetId = extractSpreadsheetId(process.env.GOOGLE_SHEETS_SPREADSHEET_ID);
  if (!spreadsheetId) return { skipped: true, reason: "no_spreadsheet_id" };

  const run = async () => {
    const accessToken = await getSheetsAccessToken();
    if (!accessToken) return { skipped: true, reason: "no_service_account" };

    const tabName = getSyncTabName();
    const sheetId = await ensureSyncTab(accessToken, spreadsheetId, tabName);

    const state = await getState().catch(() => ({ users: [] }));
    const users = state.users || [];
    const editorNames = [...new Set([
      ...DEFAULT_EDITOR_NAMES,
      ...users
        .filter((u) => ["edit", "video"].includes(u.role) && !u.isTeamLead && u.name)
        .map((u) => u.name),
    ])];
    const rowValues = buildRow(task, users);

    const idCol = await sheetsFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${tabName}!A2:A`)}`,
      accessToken
    );
    const rows = idCol.values || [];
    const existingOffset = rows.findIndex((r) => String(r?.[0] || "").trim() === String(task.id));

    if (existingOffset !== -1) {
      const rowNum = existingOffset + 2;
      await sheetsFetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${tabName}!A${rowNum}:Q${rowNum}`)}?valueInputOption=USER_ENTERED`,
        accessToken,
        {
          method: "PUT",
          body: JSON.stringify({ values: [rowValues] }),
        }
      );
      if (sheetId !== undefined) {
        await formatEntryRow(accessToken, spreadsheetId, sheetId, rowNum, editorNames);
      }
      return { synced: true, action: "updated", tab: tabName, row: rowNum };
    }

    const appended = await sheetsFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${tabName}!A:Q`)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      accessToken,
      {
        method: "POST",
        body: JSON.stringify({ values: [rowValues] }),
      }
    );
    const updatedRange = appended.updates?.updatedRange || "";
    const rowMatch = updatedRange.match(/![A-Z]+(\d+):/);
    const appendedRowNum = rowMatch ? Number(rowMatch[1]) : (rows.length + 2);
    if (sheetId !== undefined && appendedRowNum >= 2) {
      await formatEntryRow(accessToken, spreadsheetId, sheetId, appendedRowNum, editorNames);
    }
    return { synced: true, action: "appended", tab: tabName, row: appendedRowNum };
  };

  writeQueue = writeQueue.then(run, run);
  return writeQueue;
}

export function scheduleSheetSync(task) {
  void syncTaskToSheet(task).catch((err) => {
    console.error("[Google Sheets Sync]", err?.message || err);
  });
}
