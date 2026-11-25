import { cookies } from "next/headers";
import { after, NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { runVideoArchiveCleanup } from "@/lib/video/archive-maintenance";
import {
  exchangeDriveAuthorizationCode,
  logDriveDiagnostic,
  markDriveIntegrationState,
} from "@/lib/video/drive-archive";

export const runtime = "nodejs";

const STATE_COOKIE = "plix_drive_oauth_state";

function dashboardRedirect(request, status) {
  const response = NextResponse.redirect(new URL(`/?googleDrive=${status}`, request.url));
  response.cookies.delete(STATE_COOKIE);
  return response;
}

export async function GET(request) {
  const user = await getServerSession();
  if (!user || !["administrator", "master_admin"].includes(user.role)) {
    return NextResponse.json({ error: "Administrator authentication required." }, { status: 403 });
  }

  const url = new URL(request.url);
  const error = url.searchParams.get("error");
  if (error) {
    await markDriveIntegrationState("authorization_failed", {
      code: `GOOGLE_${error.toUpperCase()}`,
      message: "Google authorization was declined or cancelled.",
    });
    return dashboardRedirect(request, "failed");
  }

  const code = url.searchParams.get("code");
  const returnedState = url.searchParams.get("state");
  const cookieStore = await cookies();
  const expectedState = cookieStore.get(STATE_COOKIE)?.value;
  if (!code || !expectedState || returnedState !== expectedState) {
    const stateError = new Error("Invalid or expired Google OAuth state. Restart the connection flow.");
    stateError.code = "GOOGLE_OAUTH_STATE_INVALID";
    logDriveDiagnostic("oauth_state_validation", stateError, { hasCode: Boolean(code), hasExpectedState: Boolean(expectedState) });
    await markDriveIntegrationState("authorization_failed", {
      code: stateError.code,
      message: stateError.message,
    });
    return dashboardRedirect(request, "failed");
  }

  const redirectUri = process.env.GOOGLE_DRIVE_REDIRECT_URI ||
    new URL("/api/integrations/google-drive/callback", request.url).toString();

  try {
    await exchangeDriveAuthorizationCode(code, redirectUri);
    after(async () => {
      try {
        const retry = await runVideoArchiveCleanup();
        console.info("[Google Drive Integration]", {
          operation: "archive_retry_after_oauth",
          result: retry,
        });
      } catch (archiveError) {
        logDriveDiagnostic("archive_retry_after_oauth", archiveError);
      }
    });
    return dashboardRedirect(request, "connected");
  } catch (exchangeError) {
    logDriveDiagnostic("oauth_callback_exchange", exchangeError, { redirectUriMatched: true });
    await markDriveIntegrationState("authorization_failed", {
      code: exchangeError.code || "GOOGLE_AUTHORIZATION_FAILED",
      message: exchangeError.message || "Google Drive authorization failed.",
    });
    return dashboardRedirect(request, "failed");
  }
}
