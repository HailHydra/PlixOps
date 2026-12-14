import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { findUserByEmail } from "@/lib/auth/users";
import { setLocalUserPassword } from "@/lib/auth/passwords";
import { createServerSupabaseClient, hasSupabaseTrackerConfig } from "@/lib/master-admin/tracker-data";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request) {
  try {
    const sessionUser = await getServerSession();
    if (!sessionUser) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const body = await request.json();
    const newPassword = String(body.newPassword || "");

    if (newPassword.length < 6) {
      return NextResponse.json(
        { error: "New password must be at least 6 characters long." },
        { status: 400 }
      );
    }
    if (newPassword.length > 128) {
      return NextResponse.json(
        { error: "New password is too long." },
        { status: 400 }
      );
    }

    let updatedSupabase = false;
    let updatedLocal = false;

    const seededUser = findUserByEmail(sessionUser.email);
    if (seededUser) {
      await setLocalUserPassword(seededUser.email, newPassword);
      updatedLocal = true;
    }

    if (hasSupabaseTrackerConfig()) {
      const adminClient = createServerSupabaseClient();
      if (adminClient) {
        let targetAuthId = UUID_REGEX.test(String(sessionUser.id || "")) ? sessionUser.id : null;
        if (!targetAuthId && sessionUser.email) {
          const { data: listed } = await adminClient.auth.admin.listUsers();
          const matched = (listed?.users || []).find(
            (u) => u.email?.toLowerCase() === sessionUser.email.toLowerCase()
          );
          targetAuthId = matched?.id || null;
        }
        if (targetAuthId) {
          const { error } = await adminClient.auth.admin.updateUserById(targetAuthId, {
            password: newPassword,
          });
          if (error) {
            throw Object.assign(new Error(error.message || "Failed to update password in Supabase."), {
              status: 500,
            });
          }
          updatedSupabase = true;
        }
      }
    }

    if (!updatedLocal && !updatedSupabase) {
      return NextResponse.json(
        { error: "Unable to locate your account for password reset." },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json(
      { error: error.message || "Failed to reset password" },
      { status: error.status || 500 }
    );
  }
}
