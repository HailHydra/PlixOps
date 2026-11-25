import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { runVideoArchiveCleanup } from "@/lib/video/archive-maintenance";

export const runtime = "nodejs";

export async function POST(request) {
  try {
    const sessionUser = await getServerSession();
    const configuredSecret = process.env.VIDEO_ARCHIVE_CRON_SECRET;
    const suppliedSecret = request.headers.get("x-cron-secret");
    const isAdministrator = ["administrator", "master_admin"].includes(sessionUser?.role);
    const hasCronAccess = Boolean(configuredSecret && suppliedSecret === configuredSecret);
    if (!isAdministrator && !hasCronAccess) {
      return NextResponse.json({ error: "Administrator or cron authentication required." }, { status: 403 });
    }
    return NextResponse.json(await runVideoArchiveCleanup());
  } catch (error) {
    return NextResponse.json({ error: error.message || "Video archive cleanup failed." }, { status: 500 });
  }
}
