import { NextResponse } from "next/server";
import { CreateBriefSchema } from "@/lib/workflow/contracts";
import { filterTasksForUser, initializeBrief } from "@/lib/workflow/engine";
import { getState, mutateState } from "@/lib/store/unified-store";
import { getServerSession } from "@/lib/auth/session";
import { scheduleVideoArchiveCleanup } from "@/lib/video/archive-maintenance";
import { scheduleSheetSync } from "@/lib/sheets/sync";

export async function GET(request) {
  try {
    const sessionUser = await getServerSession();
    if (!sessionUser) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    scheduleVideoArchiveCleanup();

    const state = await getState();
    const visibleTasks = filterTasksForUser(state.tasks, sessionUser);

    return NextResponse.json({
      team: sessionUser.role,
      userId: sessionUser.id,
      tasks: visibleTasks,
      totalCount: visibleTasks.length,
      users: state.users,
      revision: state.revision,
    });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Failed to fetch tasks" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const sessionUser = await getServerSession();
    if (!sessionUser) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (!["brand", "administrator"].includes(sessionUser.role)) {
      return NextResponse.json({ error: "Only the Brand team can create briefs." }, { status: 403 });
    }

    const body = await request.json();
    // Ownership comes from the verified session, not the request body.
    body.brandOwnerId = sessionUser.id;
    body.creatorId = sessionUser.id;
    if (!body.title) {
      body.title = String(body.hookName || "").trim() ||
        [body.product, body.contentType].filter(Boolean).join(" — ") ||
        "Brand brief";
    }
    const parsed = CreateBriefSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid brief submission" },
        { status: 400 }
      );
    }

    const actor = sessionUser.name || "Brand Manager";
    const { id: _clientId, ...input } = parsed.data;

    const { result } = await mutateState(async ({ tasks, users }) => {
      const taken = new Set(tasks.map((task) => task.id));
      let newTask;
      do {
        newTask = initializeBrief(input, actor, users);
      } while (taken.has(newTask.id));
      tasks.unshift(newTask);
      return newTask;
    }, actor);

    scheduleSheetSync(result);
    return NextResponse.json({ task: result }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Failed to create brief" }, { status: 500 });
  }
}

