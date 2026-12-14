import { NextResponse } from "next/server";
import { createAuthClient } from "@/lib/auth/session";
import { getWorkspaceUser } from "@/lib/auth/directory";

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (!email || !password) {
      return NextResponse.json({ error: "Email and password are required." }, { status: 400 });
    }

    const supabase = await createAuthClient();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !data?.user) {
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    const user = await getWorkspaceUser(data.user.id);
    if (!user) {
      await supabase.auth.signOut();
      return NextResponse.json(
        { error: "Your account is not part of the Plix Ops workspace. Ask an admin to add you." },
        { status: 403 }
      );
    }

    // Supabase's signed session cookies were set on the response by the auth client.
    return NextResponse.json({ success: true, user });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Login failed" }, { status: error.status || 500 });
  }
}
