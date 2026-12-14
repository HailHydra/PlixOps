import { NextResponse } from "next/server";
import { getServerSession } from "./session";

/**
 * Returns { user } for a signed-in workspace member (optionally limited to
 * `roles`; administrators always pass), or { response } with a 401/403 to
 * return from the route handler.
 */
export async function requireSession(roles = null) {
  const user = await getServerSession();
  if (!user) {
    return { response: NextResponse.json({ error: "Authentication required" }, { status: 401 }) };
  }
  if (roles && user.role !== "administrator" && !roles.includes(user.role)) {
    return { response: NextResponse.json({ error: "Your team cannot perform this action." }, { status: 403 }) };
  }
  return { user };
}
