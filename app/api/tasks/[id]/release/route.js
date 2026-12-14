import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/guard";
import { resolveCategoryRouting, shouldRouteDirectlyToVideo } from "@/lib/workflow/constants";
import { transitionTask } from "@/lib/workflow/engine";
import { mutateState } from "@/lib/store/unified-store";
import { scheduleSheetSync } from "@/lib/sheets/sync";

export async function POST(request, context) {
  try {
    const auth = await requireSession(["brand"]);
    if (auth.response) return auth.response;
    const actor = auth.user.name || "Brand Approver";
    const { id } = await context.params;

    const { result } = await mutateState(async ({ tasks, users }) => {
      const index = tasks.findIndex((t) => t.id === id);
      if (index === -1) throw new Error(`Task ${id} not found`);

      const current = tasks[index];
      const routing = resolveCategoryRouting(current.category, users);
      const routesDirectlyToVideo = shouldRouteDirectlyToVideo(current.contentType);
      const nextState = routesDirectlyToVideo ? "editing_queue" : "social_research";

      const updated = transitionTask(
        current,
        nextState,
        actor,
        routesDirectlyToVideo
          ? `Released ${current.contentType} brief directly to the Video queue.`
          : `Released brief to Content scripting queue.`
      );

      if (routesDirectlyToVideo) {
        updated.workflowType = "direct_to_video";
        updated.scriptOwnerId = null;
        updated.contentOwnerId = null;
        updated.editorId = null;
      } else if (!updated.scriptOwnerId && routing.writerId) {
        updated.scriptOwnerId = routing.writerId;
        updated.contentOwnerId = routing.writerId;
      }

      tasks[index] = updated;
      return updated;
    }, actor);

    scheduleSheetSync(result);
    return NextResponse.json({ task: result });
  } catch (error) {
    return NextResponse.json(
      { error: error.message || "Failed to release draft brief" },
      { status: 500 }
    );
  }
}

