import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { mutateState } from "@/lib/store/unified-store";
import { transitionTask } from "@/lib/workflow/engine";

export async function POST(request, context) {
  try {
    const sessionUser = await getServerSession();
    if (!sessionUser) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (sessionUser.role !== "performance") {
      return NextResponse.json(
        { error: "Only Performance Team members can request a video redo." },
        { status: 403 }
      );
    }

    const { id } = await context.params;
    const body = await request.json();
    const comment = String(body.comment || "").trim();
    if (!comment) {
      return NextResponse.json({ error: "A comment for the Video Team is required." }, { status: 400 });
    }

    const { result } = await mutateState(async ({ tasks }) => {
      const index = tasks.findIndex((task) => task.id === id);
      if (index === -1) {
        throw Object.assign(new Error(`Task ${id} not found`), { status: 404 });
      }

      const current = tasks[index];
      if (current.state !== "ready_for_performance") {
        throw Object.assign(
          new Error("Video changes can only be requested from Ready for live."),
          { status: 409 }
        );
      }

      const actorName = sessionUser.name || "Performance Team";
      const updated = transitionTask(
        current,
        "performance_changes_requested",
        actorName,
        `Requested a Video Team redo: ${comment}`
      );

      updated.performanceChangeRequests = [
        {
          id: `performance-change-${Date.now()}`,
          comment,
          requestedBy: actorName,
          requestedById: sessionUser.id,
          requestedAt: new Date().toISOString(),
          status: "pending",
        },
        ...(current.performanceChangeRequests || []),
      ];
      updated.finalVideoUrl = null;
      updated.finalVideoSubmittedById = null;
      updated.finalVideoSubmittedAt = null;

      tasks[index] = updated;
      return updated;
    }, sessionUser.name || "Performance Team");

    return NextResponse.json({ task: result });
  } catch (error) {
    return NextResponse.json(
      { error: error.message || "Failed to request video changes" },
      { status: error.status || 500 }
    );
  }
}
