import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import {
  getDriveIntegrationStatus,
  getVideoArchiveFolderId,
  logDriveDiagnostic,
  verifyDriveDestinationFolder,
} from "@/lib/video/drive-archive";

export const runtime = "nodejs";

export async function GET(request) {
  const user = await getServerSession();
  if (!user || !["administrator", "master_admin"].includes(user.role)) {
    return NextResponse.json({ error: "Administrator authentication required." }, { status: 403 });
  }

  const integration = await getDriveIntegrationStatus();
  let destination = {
    id: getVideoArchiveFolderId(),
    verified: false,
    canAddFiles: null,
  };

  if (integration.connected && new URL(request.url).searchParams.get("verify") === "true") {
    try {
      destination = { ...(await verifyDriveDestinationFolder()), verified: true };
    } catch (error) {
      logDriveDiagnostic("drive_destination_verification", error);
      destination = {
        ...destination,
        error: {
          code: error.code || "GOOGLE_DESTINATION_CHECK_FAILED",
          message: error.message || "Could not verify the Drive destination folder.",
        },
      };
    }
  }

  return NextResponse.json({ ...integration, destination }, {
    headers: { "Cache-Control": "no-store" },
  });
}
