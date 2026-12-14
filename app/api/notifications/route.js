import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { getState, mutateState } from "@/lib/store/unified-store";

export const runtime = "nodejs";

function normalizeTeam(role) {
  return role === "edit" ? "video" : role;
}

function isNotificationForUser(notification, user) {
  if (!user) return false;
  if (["administrator", "master_admin"].includes(user.role)) return true;
  const team = normalizeTeam(user.role);
  return notification.targetTeam === team || notification.targetTeam === user.role;
}

export async function GET() {
  const user = await getServerSession();
  if (!user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const state = await getState();
  const notifications = (state.notifications || []).filter((item) => isNotificationForUser(item, user));
  return NextResponse.json({ notifications }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request) {
  const user = await getServerSession();
  if (!user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const body = await request.json().catch(() => ({}));
  if (!body?.title || !body?.message || !body?.targetTeam) {
    return NextResponse.json({ error: "targetTeam, title, and message are required." }, { status: 400 });
  }

  const entry = {
    id: body.id || `notif-${Date.now()}`,
    taskId: body.taskId || null,
    targetTeam: body.targetTeam,
    type: body.type || "handoff",
    title: String(body.title),
    message: String(body.message),
    actorName: body.actorName || user.name || "Team Member",
    recipientName: body.recipientName || body.targetTeam,
    recipientPhone: body.recipientPhone || "",
    recipientEmail: body.recipientEmail || "",
    createdAt: body.createdAt || new Date().toISOString(),
    read: false,
    channels: Array.isArray(body.channels) ? body.channels : ["in_app"],
    smsStatus: body.smsStatus || null,
    emailStatus: body.emailStatus || null,
  };

  await mutateState(async ({ notifications }) => {
    const filtered = notifications.filter((item) => item.id !== entry.id);
    notifications.splice(0, notifications.length, entry, ...filtered.slice(0, 199));
    return entry;
  }, user.name || "System");

  return NextResponse.json({ notification: entry }, { status: 201 });
}

export async function PATCH(request) {
  const user = await getServerSession();
  if (!user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const body = await request.json().catch(() => ({}));
  const markAllRead = Boolean(body?.markAllRead);
  const targetId = body?.id ? String(body.id) : null;

  if (!markAllRead && !targetId) {
    return NextResponse.json({ error: "Provide id or markAllRead: true." }, { status: 400 });
  }

  const { result } = await mutateState(async ({ notifications }) => {
    let updated = 0;
    for (let i = 0; i < notifications.length; i += 1) {
      const item = notifications[i];
      if (!isNotificationForUser(item, user)) continue;
      if ((markAllRead || item.id === targetId) && !item.read) {
        notifications[i] = { ...item, read: true };
        updated += 1;
      }
    }
    return { updated };
  }, user.name || "Team Member");

  return NextResponse.json(result);
}
