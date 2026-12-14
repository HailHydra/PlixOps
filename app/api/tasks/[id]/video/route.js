import { NextResponse } from "next/server";
import { transitionTask } from "@/lib/workflow/engine";
import { mutateState } from "@/lib/store/unified-store";
import { saveReviewVideo, deleteReviewVideo, readReviewVideo } from "@/lib/video/storage";
import { archiveLinkedVideo, archiveUploadedVideo } from "@/lib/video/drive-archive";
import { scheduleVideoArchiveCleanup } from "@/lib/video/archive-maintenance";
import { getServerSession } from "@/lib/auth/session";
import { scheduleSheetSync } from "@/lib/sheets/sync";

export const runtime = "nodejs";

export async function POST(request, context) {
  let asset = null;
  try {
    const sessionUser = await getServerSession();
    if (!sessionUser) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (!["edit", "video"].includes(sessionUser.role)) {
      return NextResponse.json(
        { error: "Only Video Team members and editing managers can submit video cuts." },
        { status: 403 }
      );
    }

    const { id } = await context.params;
    const contentType = request.headers.get("content-type") || "";

    let videoUrl = "";
    let comment = "";
    let aspectRatio = "9:16";

    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("video");
      comment = form.get("comment") || "";
      aspectRatio = form.get("aspectRatio") || "9:16";

      if (file && typeof file.arrayBuffer === "function" && file.size > 0) {
        asset = await saveReviewVideo(file);
        videoUrl = `/api/tasks/${encodeURIComponent(id)}/video/${asset.key}`;
      } else {
        videoUrl = form.get("videoUrl") || "";
      }
    } else {
      const body = await request.json();
      videoUrl = body.videoUrl || "";
      comment = body.comment || "";
      aspectRatio = body.aspectRatio || "9:16";
    }

    if (!videoUrl) {
      return NextResponse.json({ error: "Please upload a video file or provide a video link." }, { status: 400 });
    }

    const { result } = await mutateState(async ({ tasks }) => {
      const index = tasks.findIndex((t) => t.id === id);
      if (index === -1) throw new Error(`Task ${id} not found`);

      const current = tasks[index];
      if (!["editing_queue", "editing_in_progress", "changes_requested", "performance_changes_requested"].includes(current.state)) {
        throw Object.assign(new Error("This task is not awaiting a Video Team cut."), { status: 409 });
      }
      const version = Math.max(0, ...(current.versions || []).map((item) => Number(item.number) || 0)) + 1;
      const actorName = sessionUser.name || "Video Team";
      let driveArchive;
      if (asset) {
        const { bytes } = await readReviewVideo(asset);
        driveArchive = await archiveUploadedVideo({
          taskId: current.id,
          taskTitle: current.title,
          version,
          asset,
          bytes,
        });
      } else {
        driveArchive = await archiveLinkedVideo({
          taskId: current.id,
          taskTitle: current.title,
          version,
          videoUrl,
        });
      }

      let updated = transitionTask(
        current,
        "approval_pending",
        actorName,
        `Submitted video cut v${version} to the Brand Team review queue.`
      );

      updated.videoLink = videoUrl;
      updated.videoAsset = asset;
      updated.aspectRatio = aspectRatio;
      updated.driveArchive = { ...driveArchive, version };

      // Add to versions
      updated.versions = updated.versions || [];
      updated.versions.unshift({
        id: `ver-${Date.now()}`,
        number: version,
        videoUrl,
        videoAsset: asset,
        aspectRatio,
        comment,
        status: "In review",
        submittedAt: new Date().toISOString(),
        lastAccessedAt: new Date().toISOString(),
        driveArchive,
      });

      // Add pending video approval
      updated.approvals = updated.approvals || [];
      updated.approvals.unshift({
        id: `appr-vid-${Date.now()}`,
        type: "video",
        status: "pending",
        requestedBy: actorName,
        requestedById: sessionUser.id,
        targetTeam: "brand",
        comment,
        requestedAt: new Date().toISOString(),
      });

      updated.performanceChangeRequests = (updated.performanceChangeRequests || []).map((request) =>
        request.status === "pending"
          ? { ...request, status: "resubmitted", resubmittedAt: new Date().toISOString() }
          : request
      );

      tasks[index] = updated;
      return updated;
    }, sessionUser.name || "Video Team");

    scheduleVideoArchiveCleanup();
    scheduleSheetSync(result);
    return NextResponse.json({ task: result });
  } catch (error) {
    if (asset) await deleteReviewVideo(asset).catch(() => {});
    return NextResponse.json(
      { error: error.message || "Failed to submit video" },
      { status: error.status || 500 }
    );
  }
}
