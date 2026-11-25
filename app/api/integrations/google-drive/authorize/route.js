import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { getDriveOAuthClient, markDriveIntegrationState } from "@/lib/video/drive-archive";

export const runtime = "nodejs";

const STATE_COOKIE = "plix_drive_oauth_state";

export async function GET(request) {
  const user = await getServerSession();
  if (!user || !["administrator", "master_admin"].includes(user.role)) {
    return NextResponse.json({ error: "Administrator authentication required." }, { status: 403 });
  }

  const client = await getDriveOAuthClient();
  if (!client) {
    return NextResponse.json({ error: "Google Drive OAuth client credentials are not installed." }, { status: 503 });
  }

  const redirectUri = process.env.GOOGLE_DRIVE_REDIRECT_URI ||
    new URL("/api/integrations/google-drive/callback", request.url).toString();
  if (client.redirectUris.length && !client.redirectUris.includes(redirectUri)) {
    await markDriveIntegrationState("authorization_failed", {
      code: "GOOGLE_REDIRECT_URI_MISMATCH",
      message: `Register ${redirectUri} exactly as an authorized redirect URI in Google Cloud.`,
    });
    return NextResponse.json({
      error: `OAuth callback mismatch. Register ${redirectUri} exactly in Google Cloud.`,
      code: "GOOGLE_REDIRECT_URI_MISMATCH",
    }, { status: 503 });
  }
  const state = crypto.randomBytes(32).toString("base64url");
  const authorizationUrl = new URL(client.authUri);
  authorizationUrl.search = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "https://www.googleapis.com/auth/drive",
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  }).toString();

  await markDriveIntegrationState("connecting");
  const response = NextResponse.redirect(authorizationUrl);
  response.cookies.set(STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 10 * 60,
    path: "/api/integrations/google-drive",
  });
  return response;
}
