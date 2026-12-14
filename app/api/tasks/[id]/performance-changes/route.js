import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { mutateState } from "@/lib/store/unified-store";
import { scheduleSheetSync } from "@/lib/sheets/sync";
import { resolveCategoryRouting } from "@/lib/workflow/constants";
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
    const target = body.target === "content" ? "content" : "edit";
    const comment = String(body.comment || "").trim();
    if (!comment) {
      return NextResponse.json(
        {
          error:
            target === "content"
              ? "A comment for the Content Team is required."
              : "A comment for the Video Team is required.",
        },
        { status: 400 }
      );
    }

    const { result } = await mutateState(async ({ tasks, users }) => {
      const index = tasks.findIndex((task) => task.id === id);
      if (index === -1) {
        throw Object.assign(new Error(`Task ${id} not found`), { status: 404 });
      }

      const current = tasks[index];
      if (current.state !== "ready_for_performance") {
        throw Object.assign(
          new Error("Changes can only be requested from Ready for live."),
          { status: 409 }
        );
      }

      const actorName = sessionUser.name || "Performance Team";
      const isContentTarget = target === "content";
      const updated = transitionTask(
        current,
        isContentTarget ? "script_changes_requested" : "performance_changes_requested",
        actorName,
        isContentTarget
          ? `Requested Content Team changes: ${comment}`
          : `Requested a Video Team redo: ${comment}`
      );

      if (isContentTarget) {
        const fallbackWriter = resolveCategoryRouting(current.category, users);
        const resolvedWriterId = current.scriptOwnerId || current.contentOwnerId || fallbackWriter?.writerId || null;
        if (resolvedWriterId) {
          updated.scriptOwnerId = resolvedWriterId;
          updated.contentOwnerId = resolvedWriterId;
          if (!updated.scriptOwnerName && fallbackWriter?.writerName && fallbackWriter.writerId === resolvedWriterId) {
            updated.scriptOwnerName = fallbackWriter.writerName;
          }
        }
        updated.contentChangeRequests = [
          {
            id: `content-change-${Date.now()}`,
            comment,
            requestedBy: actorName,
            requestedById: sessionUser.id,
            requestedByRole: "performance",
            target: "content",
            requestedAt: new Date().toISOString(),
            status: "pending",
          },
          ...(current.contentChangeRequests || []),
        ];
        updated.editorId = null;
        updated.editorAssignedById = null;
        updated.editorAssignedByName = null;
        updated.editorAssignedAt = null;
      } else {
        updated.editorId = current.editorId || current.videoSubmittedById || current.finalVideoSubmittedById || null;
        updated.performanceChangeRequests = [
          {
            id: `performance-change-${Date.now()}`,
            comment,
            target: "edit",
            requestedBy: actorName,
            requestedById: sessionUser.id,
            requestedAt: new Date().toISOString(),
            status: "pending",
          },
          ...(current.performanceChangeRequests || []),
        ];
      }

      updated.finalVideoUrl = null;
      updated.finalVideoSubmittedById = null;
      updated.finalVideoSubmittedAt = null;

      tasks[index] = updated;
      return updated;
    }, sessionUser.name || "Performance Team");

    scheduleSheetSync(result);
    return NextResponse.json({ task: result });
  } catch (error) {
    return NextResponse.json(
      { error: error.message || "Failed to request video changes" },
      { status: error.status || 500 }
    );
  }
}
