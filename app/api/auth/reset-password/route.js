import { NextResponse } from "next/server";
import { createAuthClient, getServerSession } from "@/lib/auth/session";

/** Changes the signed-in user's password in Supabase Auth. */
export async function POST(request) {
  try {
    const sessionUser = await getServerSession();
    if (!sessionUser) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const newPassword = String(body.newPassword || "");
    if (newPassword.length < 8) {
      return NextResponse.json({ error: "New password must be at least 8 characters long." }, { status: 400 });
    }
    if (newPassword.length > 128) {
      return NextResponse.json({ error: "New password is too long." }, { status: 400 });
    }

    const supabase = await createAuthClient();
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      return NextResponse.json({ error: error.message || "Failed to update password." }, { status: 400 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Failed to reset password" }, { status: error.status || 500 });
  }
}
