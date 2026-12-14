import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/guard";
import { listWorkspaceUsers } from "@/lib/auth/directory";
import { sendGmailNotification, getEmailDispatchLogs } from "@/lib/notifications/email";

export async function POST(request) {
  try {
    const auth = await requireSession();
    if (auth.response) return auth.response;
    const body = await request.json();
    const { to, recipientName, action, task, actorName, customNote, dashboardUrl } = body;

    if (!to) {
      return NextResponse.json({ error: "Missing recipient email address ('to')" }, { status: 400 });
    }
    // Only workspace members can be emailed, so this route cannot be used as an open relay.
    const memberEmails = new Set((await listWorkspaceUsers()).map((u) => String(u.email || "").toLowerCase()).filter(Boolean));
    if (!memberEmails.has(String(to).trim().toLowerCase())) {
      return NextResponse.json({ error: "Recipient is not a workspace member." }, { status: 403 });
    }

    const result = await sendGmailNotification({
      to,
      recipientName,
      action,
      task,
      actorName,
      customNote,
      dashboardUrl,
    });

    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function GET() {
  const auth = await requireSession(["administrator"]);
  if (auth.response) return auth.response;
  const logs = getEmailDispatchLogs();
  return NextResponse.json({ logs });
}

