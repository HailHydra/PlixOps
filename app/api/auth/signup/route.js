import { NextResponse } from "next/server";
import { signUpWithSupabase } from "@/lib/auth/supabase-auth";
import { createAuthClient } from "@/lib/auth/session";

// Self sign-up cannot grant admin access; admins are provisioned by an existing admin.
const ALLOWED_TEAMS = new Set(["brand", "content", "video", "edit", "performance"]);

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const fullName = String(body.fullName || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const phone = String(body.phone || "").trim();
    const team = String(body.team || "content").trim();
    const isTeamLead = Boolean(body.isTeamLead);

    if (!fullName || !email || password.length < 8) {
      return NextResponse.json(
        { error: "Full name, valid email, and a password of at least 8 characters are required." },
        { status: 400 }
      );
    }
    if (!/^[^@\s]+@plixlife\.com$/i.test(email)) {
      return NextResponse.json({ error: "Only @plixlife.com email addresses can register." }, { status: 400 });
    }
    if (!ALLOWED_TEAMS.has(team)) {
      return NextResponse.json({ error: "Select a valid team role." }, { status: 400 });
    }

    const user = await signUpWithSupabase({ email, password, fullName, phone, team, isTeamLead });

    // Start a real Supabase session for the new account.
    const supabase = await createAuthClient();
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw Object.assign(new Error(error.message), { status: 500 });

    return NextResponse.json({ success: true, user }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Could not create account" }, { status: error.status || 500 });
  }
}
