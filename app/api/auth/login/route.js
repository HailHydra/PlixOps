import { NextResponse } from "next/server";
import { DEFAULT_TEAM_PASSWORD, findUserByEmail, findUserById, TEAM_USERS } from "@/lib/auth/users";
import { checkLocalUserPassword } from "@/lib/auth/passwords";
import { serializeSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasSupabaseTrackerConfig } from "@/lib/master-admin/tracker-data";
import { signInWithSupabasePassword } from "@/lib/auth/supabase-auth";

export async function POST(request) {
  try {
    const body = await request.json();
    const { email, password, userId, role } = body;

    let user = null;
    if (email) {
      const teamUser = findUserByEmail(email);
      if (teamUser) {
        const localCheck = await checkLocalUserPassword(teamUser.email, password);
        const passwordMatches = localCheck.hasCustomPassword
          ? localCheck.valid
          : password === DEFAULT_TEAM_PASSWORD;
        if (!passwordMatches) {
          return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
        }
        user = teamUser;
      } else if (password && hasSupabaseTrackerConfig()) {
        user = await signInWithSupabasePassword(email, password);
      }
    } else if (userId) {
      user = findUserById(userId);
    } else if (role) {
      user = TEAM_USERS.find((u) => u.role === role);
    }

    if (!user) {
      return NextResponse.json(
        { error: "Invalid credentials or no team member found matching this email." },
        { status: 401 }
      );
    }

    const token = serializeSession(user);
    const response = NextResponse.json({ success: true, user });

    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: token,
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 7, // 7 days
    });

    return response;
  } catch (error) {
    return NextResponse.json(
      { error: error.message || "Login failed" },
      { status: error.status || 500 }
    );
  }
}
