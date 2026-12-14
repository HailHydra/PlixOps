import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { mutateState } from "@/lib/store/unified-store";
import { resolveCategoryRouting } from "@/lib/workflow/constants";

function uniqueValues(values) {
  return [...new Set(values.filter(Boolean))];
}

function createRequestId(tasks) {
  const stamp = Date.now().toString(36).toUpperCase();
  let candidate = `PLX-MORE-${stamp}`;
  let suffix = 1;
  while (tasks.some((task) => task.id === candidate)) {
    candidate = `PLX-MORE-${stamp}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

export async function POST(request, context) {
  try {
    const sessionUser = await getServerSession();
    if (!sessionUser) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (sessionUser.role !== "performance") {
      return NextResponse.json(
        { error: "Only Performance Team members can request more content." },
        { status: 403 }
      );
    }

    const { id } = await context.params;
    const body = await request.json();
    const additionalComments = String(body.additionalComments || "").trim();
    if (!additionalComments) {
      return NextResponse.json({ error: "Additional comments are required." }, { status: 400 });
    }
    if (additionalComments.length > 4000) {
      return NextResponse.json({ error: "Additional comments must be 4,000 characters or fewer." }, { status: 400 });
    }

    const { result } = await mutateState(async ({ tasks, users }) => {
      const sourceIndex = tasks.findIndex((task) => task.id === id);
      if (sourceIndex === -1) {
        throw Object.assign(new Error(`Task ${id} not found`), { status: 404 });
      }

      const source = tasks[sourceIndex];
      if (source.state !== "published") {
        throw Object.assign(
          new Error("More content can only be requested from a Live card."),
          { status: 409 }
        );
      }

      const now = new Date().toISOString();
      const routedWriterId = resolveCategoryRouting(source.category, users).writerId;
      const preferredWriterIds = [source.scriptOwnerId, source.contentOwnerId, routedWriterId];
      const writer = preferredWriterIds
        .map((writerId) => users.find((user) => user.id === writerId && user.role === "content"))
        .find(Boolean) || users.find((user) => user.role === "content") || null;
      const sourceVideoUrl = source.finalVideoUrl || source.videoLink ||
        (source.versions || []).find((version) => version.videoUrl)?.videoUrl || "";
      const sourceScriptUrl = source.scriptLink ||
        (source.assets || []).find((asset) => asset.type === "script" && asset.url)?.url ||
        (source.approvals || []).find((approval) => approval.type === "script" && approval.scriptUrl)?.scriptUrl || "";
      const sourceContentComment = (source.approvals || []).find((approval) =>
        approval.type === "script" && approval.comment
      )?.comment || "";
      const sourceVideoComment = (source.approvals || []).find((approval) =>
        approval.type === "video" && approval.comment
      )?.comment || (source.versions || []).find((version) => version.comment)?.comment || "";
      const newTaskId = createRequestId(tasks);

      const contentTask = {
        id: newTaskId,
        title: `${source.title} — more similar content`,
        hookName: source.hookName || source.title,
        brand: source.brand || "Plix",
        product: source.product,
        campaign: source.campaign || "More Content Request",
        briefType: source.briefType || "video",
        sourceSheet: source.sourceSheet || "Work Plan",
        category: source.category,
        contentType: source.contentType,
        priority: source.priority || "P1",
        state: "social_research",
        workflowType: "similar_video",
        summary: source.summary || "",
        additionalComments,
        platform: source.platform || "Instagram",
        brandOwnerId: source.brandOwnerId || null,
        creatorId: sessionUser.id,
        scriptOwnerId: writer?.id || null,
        contentOwnerId: writer?.id || null,
        editorId: null,
        publisherId: null,
        references: uniqueValues([
          sourceVideoUrl,
          sourceScriptUrl,
          source.liveUrl,
          ...(source.references || []),
        ]),
        sourceTaskId: source.id,
        sourceInputs: {
          videoUrl: sourceVideoUrl,
          scriptUrl: sourceScriptUrl,
          liveUrl: source.liveUrl || "",
          brandComments: source.summary || "",
          contentComments: sourceContentComment,
          videoComments: sourceVideoComment,
          performanceComments: additionalComments,
        },
        assets: [],
        approvals: [],
        stageDurations: [
          {
            stage: "content_scripting",
            team: "content",
            iteration: 1,
            startedAt: now,
            completedAt: null,
            durationSeconds: null,
            durationHours: null,
            actor: sessionUser.name || "Performance Team",
          },
        ],
        activity: [
          {
            at: now,
            actor: sessionUser.name || "Performance Team",
            team: "Performance",
            text: `Requested more similar content from live task ${source.id}: ${additionalComments}`,
            state: "social_research",
          },
        ],
        updatedAt: now,
      };

      const updatedSource = {
        ...source,
        contentExpansionRequests: [
          {
            id: `content-expansion-${Date.now()}`,
            taskId: newTaskId,
            additionalComments,
            requestedBy: sessionUser.name || "Performance Team",
            requestedById: sessionUser.id,
            requestedAt: now,
          },
          ...(source.contentExpansionRequests || []),
        ],
        activity: [
          {
            at: now,
            actor: sessionUser.name || "Performance Team",
            team: "Performance",
            text: `Requested more similar content in ${newTaskId}: ${additionalComments}`,
            state: "published",
          },
          ...(source.activity || []),
        ],
        updatedAt: now,
      };

      tasks[sourceIndex] = updatedSource;
      tasks.unshift(contentTask);
      return { task: contentTask, sourceTask: updatedSource, assignedWriter: writer };
    }, sessionUser.name || "Performance Team");

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: error.message || "Failed to request more content" },
      { status: error.status || 500 }
    );
  }
}
