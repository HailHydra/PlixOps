import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { mutateState } from "@/lib/store/unified-store";
import { scheduleSheetSync } from "@/lib/sheets/sync";

export async function POST(request, context) {
  try {
    const { id } = await context.params;
    const body = await request.json();
    const { scriptOwnerId, editorId, brandOwnerId } = body;
    const sessionUser = await getServerSession();

    // STRICT MANAGER ENFORCEMENT: Only editing managers or admins can assign editors
    if (editorId !== undefined && sessionUser?.role !== "administrator" && !sessionUser?.isTeamLead) {
      return NextResponse.json({ error: "Only editing managers can assign editors" }, { status: 403 });
    }

    const { result } = await mutateState(async ({ tasks, users }) => {
      const index = tasks.findIndex((t) => t.id === id);
      if (index === -1) throw new Error(`Task ${id} not found`);

      const current = tasks[index];
      const now = new Date().toISOString();

      const updated = {
        ...current,
        updatedAt: now,
      };

      if (scriptOwnerId !== undefined) {
        const canAssignWriter = !sessionUser || ["content", "brand", "administrator", "master_admin"].includes(sessionUser.role);
        if (!canAssignWriter) throw new Error("You cannot assign Content Team work");
        if (sessionUser && sessionUser.role === "content" && current.scriptOwnerId !== sessionUser.id && current.contentOwnerId !== sessionUser.id) {
          throw new Error("You can only reassign a task currently allocated to you");
        }
        const previousWriter = current.scriptOwnerId
          ? users.find((user) => user.id === current.scriptOwnerId)
          : null;
        const writer = scriptOwnerId ? users.find((user) => user.id === scriptOwnerId) : null;
        if (scriptOwnerId && (!writer || writer.role !== "content")) {
          throw new Error("Select a valid Content Team member");
        }
        const actorName = sessionUser?.name || "Content Writer";
        const fromName = previousWriter?.name || "Unassigned";
        const toName = writer?.name || "Unassigned";
        const changeText = writer
          ? `Assigned content writer: ${fromName} -> ${toName}.`
          : `Unassigned content writer (was ${fromName}).`;

        updated.scriptOwnerId = scriptOwnerId || null;
        updated.contentOwnerId = scriptOwnerId || null;
        updated.scriptAssignedById = scriptOwnerId ? (sessionUser?.id || null) : null;
        updated.scriptAssignedByName = scriptOwnerId ? actorName : null;
        updated.scriptAssignedAt = scriptOwnerId ? now : null;
        updated.assignmentHistory = [
          {
            id: `assign-writer-${Date.now()}`,
            type: "writer",
            fromId: previousWriter?.id || null,
            fromName,
            toId: writer?.id || null,
            toName,
            actor: actorName,
            at: now,
          },
          ...(updated.assignmentHistory || []),
        ];
        updated.stageHistory = [
          ...(updated.stageHistory || []),
          {
            stage: updated.state,
            action: "assignment_change",
            role: "writer",
            fromName,
            toName,
            at: now,
            actor: actorName,
            comment: changeText,
          },
        ];
        updated.writerAssignmentNudge = writer && writer.id !== sessionUser?.id
          ? {
              id: `nudge-writer-${Date.now()}`,
              targetUserId: writer.id,
              targetRole: "content",
              assignedBy: actorName,
              assignedAt: now,
              taskId: current.id,
              hookName: current.hookName || current.title,
              product: current.product,
            }
          : null;
        updated.activity = [
          {
            at: now,
            actor: actorName,
            team: "Content",
            text: changeText,
          },
          ...(updated.activity || []),
        ];
      }
      if (editorId !== undefined) {
        const previousEditor = current.editorId
          ? users.find((user) => user.id === current.editorId)
          : null;
        const editor = editorId ? users.find((user) => user.id === editorId) : null;
        if (editorId && (!editor || !["edit", "video"].includes(editor.role) || editor.isTeamLead)) {
          throw new Error("Select a valid editing team member");
        }
        if (!["editing_queue", "editing_in_progress", "changes_requested", "performance_changes_requested", "approval_pending"].includes(current.state)) {
          throw new Error("Editors can only be assigned after script approval");
        }

        const actorName = sessionUser?.name || "Editing Manager";
        const fromName = previousEditor?.name || "Unassigned";
        const toName = editor?.name || "Unassigned";
        const changeText = editorId
          ? `Assigned editor: ${fromName} -> ${toName}.`
          : `Returned video to unassigned dispatch queue (was ${fromName}).`;

        updated.editorId = editorId || null;
        updated.editorAssignedById = editorId ? (sessionUser?.id || "mgr") : null;
        updated.editorAssignedByName = editorId ? actorName : null;
        updated.editorAssignedAt = editorId ? now : null;
        if (editorId && current.state === "editing_queue") {
          updated.state = "editing_in_progress";
          updated.editingStartedAt = updated.editingStartedAt || now;
        } else if (!editorId && current.state === "editing_in_progress") {
          updated.state = "editing_queue";
        }
        updated.assignmentHistory = [
          {
            id: `assign-editor-${Date.now()}`,
            type: "editor",
            fromId: previousEditor?.id || null,
            fromName,
            toId: editor?.id || null,
            toName,
            actor: actorName,
            at: now,
          },
          ...(updated.assignmentHistory || []),
        ];
        updated.stageHistory = [
          ...(updated.stageHistory || []),
          {
            stage: updated.state,
            action: "assignment_change",
            role: "editor",
            fromName,
            toName,
            at: now,
            actor: actorName,
            comment: changeText,
          },
        ];
        updated.editorAssignmentNudge = editor && editor.id !== sessionUser?.id
          ? {
              id: `nudge-editor-${Date.now()}`,
              targetUserId: editor.id,
              targetRole: "video",
              assignedBy: actorName,
              assignedAt: now,
              taskId: current.id,
              hookName: current.hookName || current.title,
              product: current.product,
            }
          : null;
        updated.activity = [
          {
            at: now,
            actor: actorName,
            team: "Video",
            text: changeText,
          },
          ...(updated.activity || []),
        ];
      }
      if (brandOwnerId !== undefined) {
        updated.brandOwnerId = brandOwnerId;
      }

      tasks[index] = updated;
      return updated;
    }, sessionUser?.name || "Dispatcher");

    scheduleSheetSync(result);
    return NextResponse.json({ task: result });
  } catch (error) {
    return NextResponse.json(
      { error: error.message || "Failed to update assignment" },
      { status: 500 }
    );
  }
}

