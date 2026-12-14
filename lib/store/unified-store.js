import { EventEmitter } from "node:events";
import { createAdminClient, getWorkspaceId } from "@/lib/supabase/server";
import { listWorkspaceUsers } from "@/lib/auth/directory";

/**
 * Supabase-backed app store.
 *
 * Each task is a full workflow document in tasks.data (what the engine reads
 * and writes), with filterable fields mirrored into columns. Writes use
 * optimistic concurrency on tasks.version: if another server instance changed
 * a task between our read and write, the mutation is re-run on fresh data.
 */

const PAGE_SIZE = 1000;
const NOTIFICATION_LIMIT = 500;
const MAX_ATTEMPTS = 4;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const runtime = globalThis.__plixUnifiedRuntime || { emitter: new EventEmitter() };
runtime.emitter.setMaxListeners(300);
globalThis.__plixUnifiedRuntime = runtime;

class ConflictError extends Error {}

// ---------------------------------------------------------------- mapping --

const uuidOrNull = (value) => (UUID.test(String(value || "")) ? value : null);
const textOrNull = (value) => (value === undefined || value === null || value === "" ? null : String(value));
function timestampOrNull(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
function hookNameOrNull(value) {
  const trimmed = String(value || "").trim();
  return trimmed ? trimmed.slice(0, 200) : null;
}

function taskToRow(task, workspaceId) {
  return {
    id: task.id,
    workspace_id: workspaceId,
    title: String(task.title || task.hookName || task.id),
    hook_name: hookNameOrNull(task.hookName),
    brand: textOrNull(task.brand) || "Plix",
    product: textOrNull(task.product),
    campaign: textOrNull(task.campaign),
    brief_type: textOrNull(task.briefType),
    source_sheet: textOrNull(task.sourceSheet),
    category: textOrNull(task.category),
    content_type: textOrNull(task.contentType),
    priority: textOrNull(task.priority) || "P1",
    state: String(task.state),
    summary: textOrNull(task.summary),
    platform: textOrNull(task.platform),
    workflow_type: textOrNull(task.workflowType) || "standard",
    script_link: textOrNull(task.scriptLink),
    video_link: textOrNull(task.videoLink),
    final_video_url: textOrNull(task.finalVideoUrl),
    live_url: textOrNull(task.liveUrl),
    drive_archive: task.driveArchive || null,
    final_video_archive: task.finalVideoArchive || null,
    brand_owner_id: uuidOrNull(task.brandOwnerId),
    script_owner_id: uuidOrNull(task.scriptOwnerId),
    editor_id: uuidOrNull(task.editorId),
    publisher_id: uuidOrNull(task.publisherId),
    created_by: uuidOrNull(task.creatorId),
    editor_assigned_by_id: uuidOrNull(task.editorAssignedById),
    editor_assigned_at: timestampOrNull(task.editorAssignedAt),
    editing_started_at: timestampOrNull(task.editingStartedAt),
    final_video_submitted_at: timestampOrNull(task.finalVideoSubmittedAt),
    published_at: timestampOrNull(task.publishedAt),
    created_at: timestampOrNull(task.brandBriefCreatedAt) || timestampOrNull(task.updatedAt) || new Date().toISOString(),
    updated_at: timestampOrNull(task.updatedAt) || new Date().toISOString(),
    data: task,
  };
}

function notificationToRow(notification, workspaceId, taskIds) {
  return {
    id: String(notification.id),
    workspace_id: workspaceId,
    task_id: taskIds.has(notification.taskId) ? notification.taskId : null,
    target_team: String(notification.targetTeam || "administrator"),
    type: String(notification.type || "handoff"),
    title: String(notification.title || ""),
    message: String(notification.message || ""),
    actor_name: textOrNull(notification.actorName),
    recipient_name: textOrNull(notification.recipientName),
    recipient_email: textOrNull(notification.recipientEmail),
    read: Boolean(notification.read),
    channels: Array.isArray(notification.channels) ? notification.channels : ["in_app"],
    created_at: timestampOrNull(notification.createdAt) || new Date().toISOString(),
    data: notification,
  };
}

/** JSON with sorted keys, so documents compare equal regardless of key order (jsonb reorders keys). */
function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

// ------------------------------------------------------------------ reads --

async function loadTaskRows(client, workspaceId) {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await client
      .from("tasks")
      .select("id, version, data")
      .eq("workspace_id", workspaceId)
      .order("updated_at", { ascending: false })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`Task read failed: ${error.message}`);
    rows.push(...data);
    if (data.length < PAGE_SIZE) return rows;
  }
}

async function loadNotificationRows(client, workspaceId) {
  const { data, error } = await client
    .from("notifications")
    .select("id, data")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false })
    .limit(NOTIFICATION_LIMIT);
  if (error) throw new Error(`Notification read failed: ${error.message}`);
  return data;
}

function latestUpdate(tasks) {
  return tasks.reduce((latest, task) => (task.updatedAt && task.updatedAt > latest ? task.updatedAt : latest), "");
}

export async function getState() {
  const client = createAdminClient();
  const workspaceId = await getWorkspaceId();
  const [taskRows, users, notificationRows] = await Promise.all([
    loadTaskRows(client, workspaceId),
    listWorkspaceUsers(),
    loadNotificationRows(client, workspaceId),
  ]);
  const tasks = taskRows.map((row) => ({ ...row.data, id: row.id }));
  const updatedAt = latestUpdate(tasks) || null;
  return {
    version: 1,
    revision: updatedAt,
    updatedAt,
    tasks,
    users,
    notifications: notificationRows.map((row) => ({ ...row.data, id: row.id })),
  };
}

// ----------------------------------------------------------------- writes --

async function writeTasks(client, workspaceId, rowsById, tasks) {
  const nextIds = new Set();
  for (const task of tasks) {
    if (!task?.id) throw new Error("Every task needs an id.");
    nextIds.add(task.id);
    const previous = rowsById.get(task.id);
    if (!previous) {
      const { error } = await client.from("tasks").insert({ ...taskToRow(task, workspaceId), version: 1 });
      if (error?.code === "23505") throw new ConflictError(`Task ${task.id} was created concurrently.`);
      if (error) throw new Error(`Task ${task.id} create failed: ${error.message}`);
      continue;
    }
    if (previous.snapshot === stableStringify(task)) continue;
    const { data, error } = await client
      .from("tasks")
      .update({ ...taskToRow(task, workspaceId), version: previous.version + 1 })
      .eq("id", task.id)
      .eq("version", previous.version)
      .select("id");
    if (error) throw new Error(`Task ${task.id} update failed: ${error.message}`);
    if (!data.length) throw new ConflictError(`Task ${task.id} changed concurrently.`);
  }

  for (const [id, previous] of rowsById) {
    if (nextIds.has(id)) continue;
    const { error } = await client.from("tasks").delete().eq("id", id).eq("version", previous.version);
    if (error) throw new Error(`Task ${id} delete failed: ${error.message}`);
  }
  return nextIds;
}

async function writeNotifications(client, workspaceId, snapshots, notifications, taskIds) {
  const nextIds = new Set();
  const changed = [];
  for (const notification of notifications) {
    if (!notification?.id) continue;
    nextIds.add(String(notification.id));
    if (snapshots.get(String(notification.id)) !== stableStringify(notification)) {
      changed.push(notificationToRow(notification, workspaceId, taskIds));
    }
  }
  if (changed.length) {
    const { error } = await client.from("notifications").upsert(changed);
    if (error) throw new Error(`Notification write failed: ${error.message}`);
  }
  const removed = [...snapshots.keys()].filter((id) => !nextIds.has(id));
  if (removed.length) {
    const { error } = await client.from("notifications").delete().in("id", removed);
    if (error) throw new Error(`Notification delete failed: ${error.message}`);
  }
}

/**
 * Runs `mutator` against fresh copies of tasks/users/notifications and
 * persists whatever it changed. Users are read-only here (managed in
 * Supabase Auth + workspace_members). The mutator may run more than once if a
 * concurrent write is detected, so it must not have external side effects.
 */
export async function mutateState(mutator, actor = "System") {
  const client = createAdminClient();
  const workspaceId = await getWorkspaceId();

  for (let attempt = 1; ; attempt += 1) {
    const [taskRows, users, notificationRows] = await Promise.all([
      loadTaskRows(client, workspaceId),
      listWorkspaceUsers(),
      loadNotificationRows(client, workspaceId),
    ]);

    const tasks = taskRows.map((row) => ({ ...row.data, id: row.id }));
    const rowsById = new Map(tasks.map((task, index) => [
      task.id,
      { version: taskRows[index].version, snapshot: stableStringify(task) },
    ]));
    const notifications = notificationRows.map((row) => ({ ...row.data, id: row.id }));
    const notificationSnapshots = new Map(notifications.map((n) => [String(n.id), stableStringify(n)]));

    const working = {
      tasks: structuredClone(tasks),
      users: structuredClone(users),
      notifications: structuredClone(notifications),
    };
    const result = await mutator({ ...working, current: { tasks, users, notifications } });

    try {
      const taskIds = await writeTasks(client, workspaceId, rowsById, working.tasks);
      await writeNotifications(client, workspaceId, notificationSnapshots, working.notifications, taskIds);
    } catch (error) {
      if (error instanceof ConflictError && attempt < MAX_ATTEMPTS) continue;
      throw Object.assign(error, { status: error instanceof ConflictError ? 409 : error.status });
    }

    const updatedAt = new Date().toISOString();
    runtime.emitter.emit("change", { type: "state.updated", revision: updatedAt, updatedAt, actor });
    return {
      state: { version: 1, revision: updatedAt, updatedAt, updatedBy: actor, ...working },
      result,
    };
  }
}

/**
 * In-process change feed for the SSE routes. Only sees writes made by this
 * server instance; Supabase Realtime replaces it for multi-instance deploys.
 */
export function subscribeToChanges(listener) {
  runtime.emitter.on("change", listener);
  return () => runtime.emitter.off("change", listener);
}
