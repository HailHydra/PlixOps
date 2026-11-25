import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { mutateState } from "@/lib/store/unified-store";
import { deliverFinalVideo } from "@/lib/workflow/video-delivery";
import { archiveApprovedFinalVideo } from "@/lib/video/drive-archive";

export async function POST(request, context) {
  try {
    const user = await getServerSession();
    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (!["edit", "video"].includes(user.role)) {
      return NextResponse.json({ error: "Only the Video Team can deliver the final approved video." }, { status: 403 });
    }
    const { id } = await context.params;
    await request.json().catch(() => ({}));

    const { result } = await mutateState(async ({ tasks }) => {
      const index = tasks.findIndex((task) => task.id === id);
      if (index === -1) throw Object.assign(new Error("Brief not found."), { status: 404 });
      const current = tasks[index];
      const latestArchivedRevision = [...(current.versions || [])]
        .sort((left, right) => (Number(right.number) || 0) - (Number(left.number) || 0))
        .find((version) => version.driveArchive?.status === "archived" && version.driveArchive.webViewLink);
      const approvedVideoUrl = current.finalVideoArchive?.webViewLink ||
        current.driveArchive?.webViewLink ||
        latestArchivedRevision?.driveArchive?.webViewLink ||
        current.videoLink;
      if (!approvedVideoUrl) {
        throw Object.assign(
          new Error("The approved video is not available in Google Drive yet. Wait for the archive retry and try again."),
          { status: 409 }
        );
      }
      const updated = deliverFinalVideo(current, { finalVideoUrl: approvedVideoUrl }, user);
      const finalVideoArchive = await archiveApprovedFinalVideo({
        taskId: updated.id,
        taskTitle: updated.title,
        videoUrl: updated.finalVideoUrl,
      });
      if (finalVideoArchive.status !== "archived") {
        throw Object.assign(
          new Error(finalVideoArchive.error || "Could not preserve the approved final video in the permanent Drive folder."),
          { status: 502 }
        );
      }
      tasks[index] = {
        ...updated,
        finalVideoUrl: finalVideoArchive.webViewLink,
        finalVideoArchive,
      };
      return tasks[index];
    }, user.name);

    return NextResponse.json({ task: result });
  } catch (error) {
    return NextResponse.json(
      { error: error.message || "Could not save the final video link." },
      { status: error.status || 500 }
    );
  }
}
