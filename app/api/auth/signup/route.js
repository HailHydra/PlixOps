import { NextResponse } from "next/server";
import { signUpWithSupabase } from "@/lib/auth/supabase-auth";
import { serializeSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";

const ALLOWED_TEAMS = new Set(["brand", "content", "video", "edit", "performance", "administrator"]);

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const fullName = String(body.fullName || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const phone = String(body.phone || "").trim();
    const team = String(body.team || "content").trim();
    const isTeamLead = Boolean(body.isTeamLead);

    if (!fullName || !email || password.length < 6) {
      return NextResponse.json(
        { error: "Full name, valid email, and a password of at least 6 characters are required." },
        { status: 400 }
      );
    }
    if (!/^[^@\s]+@plixlife\.com$/i.test(email)) {
      return NextResponse.json(
        { error: "Only @plixlife.com email addresses can register." },
        { status: 400 }
      );
    }
    if (!ALLOWED_TEAMS.has(team)) {
      return NextResponse.json({ error: "Select a valid team role." }, { status: 400 });
    }

    const user = await signUpWithSupabase({ email, password, fullName, phone, team, isTeamLead });
    const token = serializeSession(user);
    const response = NextResponse.json({ success: true, user }, { status: 201 });

    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: token,
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });

    return response;
  } catch (error) {
    return NextResponse.json(
      { error: error.message || "Could not create account" },
      { status: error.status || 500 }
    );
  }
}
