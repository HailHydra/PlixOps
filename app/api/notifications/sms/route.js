import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/guard";
import { listWorkspaceUsers } from "@/lib/auth/directory";
import { sendSmsNotification, getSmsDispatchLogs } from "@/lib/notifications/sms";

export async function POST(request) {
  try {
    const auth = await requireSession();
    if (auth.response) return auth.response;
    const body = await request.json();
    const { phone, recipientName, action, task, actorName } = body;

    if (!phone) {
      return NextResponse.json({ error: "Missing phone number" }, { status: 400 });
    }
    // Only workspace members' phone numbers can be messaged.
    const digits = (value) => String(value || "").replace(/\D/g, "").slice(-10);
    const memberPhones = new Set((await listWorkspaceUsers()).map((u) => digits(u.phone)).filter(Boolean));
    if (!memberPhones.has(digits(phone))) {
      return NextResponse.json({ error: "Recipient is not a workspace member." }, { status: 403 });
    }

    const result = await sendSmsNotification({
      phone,
      recipientName,
      action,
      task,
      actorName,
    });

    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function GET() {
  const auth = await requireSession(["administrator"]);
  if (auth.response) return auth.response;
  const logs = getSmsDispatchLogs();
  return NextResponse.json({ logs });
}
