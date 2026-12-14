import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { mutateState } from "@/lib/store/unified-store";
import { scheduleSheetSync } from "@/lib/sheets/sync";
import { transitionTask } from "@/lib/workflow/engine";

const VIDEO_WORK_STATES = ["editing_queue", "editing_in_progress", "changes_requested", "performance_changes_requested"];

export async function POST(request, context) {
  try {
    const sessionUser = await getServerSession();
    if (!sessionUser) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (!["edit", "video"].includes(sessionUser.role)) {
      return NextResponse.json(
        { error: "Only Video Team members and editing managers can request Content changes." },
        { status: 403 }
      );
    }

    const { id } = await context.params;
    const body = await request.json();
    const comment = String(body.comment || "").trim();
    if (!comment) {
      return NextResponse.json({ error: "A comment for the Content Team is required." }, { status: 400 });
    }

    const { result } = await mutateState(async ({ tasks }) => {
      const index = tasks.findIndex((task) => task.id === id);
      if (index === -1) {
        throw Object.assign(new Error(`Task ${id} not found`), { status: 404 });
      }

      const current = tasks[index];
      if (!VIDEO_WORK_STATES.includes(current.state)) {
        throw Object.assign(
          new Error("Content changes can only be requested while a task is in the Video queue."),
          { status: 409 }
        );
      }

      const actorName = sessionUser.name || "Video Team";
      const updated = transitionTask(
        current,
        "script_changes_requested",
        actorName,
        `Requested Content Team script changes: ${comment}`
      );

      updated.contentChangeRequests = [
        {
          id: `content-change-${Date.now()}`,
          comment,
          requestedBy: actorName,
          requestedById: sessionUser.id,
          requestedAt: new Date().toISOString(),
          status: "pending",
        },
        ...(current.contentChangeRequests || []),
      ];
      updated.editorId = null;
      updated.editorAssignedById = null;
      updated.editorAssignedByName = null;
      updated.editorAssignedAt = null;

      tasks[index] = updated;
      return updated;
    }, sessionUser.name || "Video Team");

    scheduleSheetSync(result);
    return NextResponse.json({ task: result });
  } catch (error) {
    return NextResponse.json(
      { error: error.message || "Failed to request Content changes" },
      { status: error.status || 500 }
    );
  }
}
