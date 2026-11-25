import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { touchVideoRevisionAccess } from "@/lib/video/archive-maintenance";

export async function POST(request, context) {
  const user = await getServerSession();
  if (!user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  const { id } = await context.params;
  const { versionId } = await request.json();
  if (!versionId || typeof versionId !== "string") {
    return NextResponse.json({ error: "Video revision ID is required." }, { status: 400 });
  }
  touchVideoRevisionAccess(id, versionId);
  return NextResponse.json({ touched: true });
}
