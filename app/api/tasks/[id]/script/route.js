import { NextResponse } from "next/server";
import { SimilarVideoHandoffSchema, SubmitScriptSchema } from "@/lib/workflow/contracts";
import { transitionTask } from "@/lib/workflow/engine";
import { mutateState } from "@/lib/store/unified-store";
import { scheduleSheetSync } from "@/lib/sheets/sync";
import { getServerSession } from "@/lib/auth/session";

export async function POST(request, context) {
  try {
    const sessionUser = await getServerSession();
    if (!sessionUser) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (sessionUser.role !== "content") {
      return NextResponse.json(
        { error: "Only Content Team members can submit scripts." },
        { status: 403 }
      );
    }

    const { id } = await context.params;
    const body = await request.json();

    const { result } = await mutateState(async ({ tasks }) => {
      const index = tasks.findIndex((t) => t.id === id);
      if (index === -1) throw new Error(`Task ${id} not found`);

      const current = tasks[index];
      if (!["social_research", "script_changes_requested"].includes(current.state)) {
        throw Object.assign(new Error("This task is not awaiting Content Team input."), { status: 409 });
      }

      // sourceTaskId/sourceInputs keeps requests created before workflowType was
      // introduced on the same direct-to-video path.
      const isSimilarVideo = current.workflowType === "similar_video" || Boolean(
        current.sourceTaskId && current.sourceInputs && current.additionalComments !== undefined
      );
      const parsed = (isSimilarVideo ? SimilarVideoHandoffSchema : SubmitScriptSchema).safeParse({
        ...body,
        taskId: id,
        hookName: body.hookName || current.hookName || current.title,
        scriptUrl: body.scriptUrl || current.sourceInputs?.scriptUrl || current.scriptLink || "",
      });
      if (!parsed.success) {
        throw Object.assign(
          new Error(parsed.error.issues[0]?.message || "Invalid script submission"),
          { status: 400 }
        );
      }

      const nextState = isSimilarVideo ? "editing_queue" : "script_approval_pending";
      const actorName = sessionUser.name || "Content Team";
      let updated = transitionTask(
        current,
        nextState,
        actorName,
        isSimilarVideo
          ? `Sent the source script and Performance Team instructions to the Video Team.`
          : `Submitted Google Docs script with Hook "${parsed.data.hookName}".`
      );

      updated.hookName = parsed.data.hookName;
      if (parsed.data.scriptUrl) updated.scriptLink = parsed.data.scriptUrl;

      // Add to assets
      updated.assets = updated.assets || [];
      if (parsed.data.scriptUrl) {
        updated.assets.unshift({
          id: `ast-${Date.now()}`,
          type: "script",
          label: "Google Docs Script",
          url: parsed.data.scriptUrl,
          submittedAt: new Date().toISOString(),
        });
      }

      if (isSimilarVideo) {
        updated.editorId = null;
        updated.editorAssignedById = null;
        updated.editorAssignedByName = null;
        updated.editorAssignedAt = null;
      }

      // Similar-video requests reuse the live campaign's script and skip a
      // duplicate Brand script review. Standard briefs keep the normal gate.
      updated.approvals = updated.approvals || [];
      updated.approvals.unshift({
        id: `appr-${Date.now()}`,
        type: "script",
        status: isSimilarVideo ? "approved" : "pending",
        requestedBy: actorName,
        requestedById: sessionUser.id,
        targetTeam: isSimilarVideo ? "video" : "brand",
        comment: parsed.data.comment,
        requestedAt: new Date().toISOString(),
        ...(isSimilarVideo ? {
          decidedBy: "Existing live campaign approval",
          decidedAt: new Date().toISOString(),
        } : {}),
      });

      tasks[index] = updated;
      return updated;
    }, sessionUser.name || "Content Team");

    scheduleSheetSync(result);
    return NextResponse.json({
      task: result,
      destinationTeam: result.state === "editing_queue" ? "video" : "brand",
    });
  } catch (error) {
    return NextResponse.json(
      { error: error.message || "Failed to submit script" },
      { status: error.status || 500 }
    );
  }
}

