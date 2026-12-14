import { after, NextResponse } from "next/server";
import { transitionTask } from "@/lib/workflow/engine";
import { getState, mutateState } from "@/lib/store/unified-store";
import { confirmReviewUpload, deleteReviewVideo, openReviewVideo } from "@/lib/video/storage";
import { archiveLinkedVideo, archiveUploadedVideo } from "@/lib/video/drive-archive";
import { scheduleVideoArchiveCleanup } from "@/lib/video/archive-maintenance";
import { requireSession } from "@/lib/auth/guard";
import { scheduleSheetSync } from "@/lib/sheets/sync";

const AWAITING_CUT = ["editing_queue", "editing_in_progress", "changes_requested", "performance_changes_requested"];

/** Records the Drive archive result on the matching version (and the task, if it is the latest cut). */
async function saveDriveArchive(taskId, versionId, driveArchive, actor) {
  await mutateState(async ({ tasks }) => {
    const index = tasks.findIndex((task) => task.id === taskId);
    if (index === -1) return null;
    const task = tasks[index];
    const versions = (task.versions || []).map((version) =>
      version.id === versionId ? { ...version, driveArchive } : version
    );
    const version = versions.find((item) => item.id === versionId);
    const isLatest = version && Number(version.number) >= Number(task.driveArchive?.version || 0);
    tasks[index] = {
      ...task,
      versions,
      ...(isLatest ? { driveArchive: { ...driveArchive, version: version.number } } : {}),
    };
    return null;
  }, actor);
}

/**
 * Submits a video cut. Body (JSON):
 *   { videoKey, videoName, videoType, comment, aspectRatio }  — file already uploaded to R2
 *   { videoUrl, comment, aspectRatio }                        — link to an existing video
 */
export async function POST(request, context) {
  let asset = null;
  try {
    const auth = await requireSession(["edit", "video"]);
    if (auth.response) return auth.response;
    const sessionUser = auth.user;
    const actorName = sessionUser.name || "Video Team";

    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    const comment = String(body.comment || "");
    const aspectRatio = body.aspectRatio || "9:16";

    let videoUrl = String(body.videoUrl || "");
    if (body.videoKey) {
      asset = await confirmReviewUpload({ key: body.videoKey, name: body.videoName, type: body.videoType });
      videoUrl = `/api/tasks/${encodeURIComponent(id)}/video/${asset.key}`;
    }
    if (!videoUrl) {
      return NextResponse.json({ error: "Please upload a video file or provide a video link." }, { status: 400 });
    }

    const now = new Date().toISOString();
    const versionId = `ver-${Date.now()}`;

    // Linked videos are copied by Drive itself (fast); uploaded files are
    // streamed from R2 to Drive after the response is sent.
    let linkedArchive = null;
    if (!asset) {
      const task = (await getState()).tasks.find((item) => item.id === id);
      if (!task) return NextResponse.json({ error: `Task ${id} not found` }, { status: 404 });
      const nextVersion = Math.max(0, ...(task.versions || []).map((item) => Number(item.number) || 0)) + 1;
      linkedArchive = await archiveLinkedVideo({ taskId: id, taskTitle: task.title, version: nextVersion, videoUrl });
    }
    const queuedArchive = { status: "pending_retry", lastAttemptAt: now, error: "Queued for Google Drive archive." };

    const { result } = await mutateState(async ({ tasks }) => {
      const index = tasks.findIndex((t) => t.id === id);
      if (index === -1) throw Object.assign(new Error(`Task ${id} not found`), { status: 404 });

      const current = tasks[index];
      if (!AWAITING_CUT.includes(current.state)) {
        throw Object.assign(new Error("This task is not awaiting a Video Team cut."), { status: 409 });
      }
      const version = Math.max(0, ...(current.versions || []).map((item) => Number(item.number) || 0)) + 1;
      const driveArchive = linkedArchive || queuedArchive;

      const updated = transitionTask(
        current,
        "approval_pending",
        actorName,
        `Submitted video cut v${version} to the Brand Team review queue.`
      );

      updated.videoLink = videoUrl;
      updated.videoAsset = asset;
      updated.aspectRatio = aspectRatio;
      updated.driveArchive = { ...driveArchive, version };

      updated.versions = updated.versions || [];
      updated.versions.unshift({
        id: versionId,
        number: version,
        videoUrl,
        videoAsset: asset,
        aspectRatio,
        comment,
        status: "In review",
        submittedAt: now,
        lastAccessedAt: now,
        driveArchive,
      });

      updated.approvals = updated.approvals || [];
      updated.approvals.unshift({
        id: `appr-vid-${Date.now()}`,
        type: "video",
        status: "pending",
        requestedBy: actorName,
        requestedById: sessionUser.id,
        targetTeam: "brand",
        comment,
        requestedAt: now,
      });

      updated.performanceChangeRequests = (updated.performanceChangeRequests || []).map((item) =>
        item.status === "pending" ? { ...item, status: "resubmitted", resubmittedAt: now } : item
      );

      tasks[index] = updated;
      return updated;
    }, actorName);

    if (asset) {
      const uploaded = asset;
      const version = result.versions[0];
      after(async () => {
        const driveArchive = await archiveUploadedVideo({
          taskId: result.id,
          taskTitle: result.title,
          version: version.number,
          asset: uploaded,
          openSource: () => openReviewVideo(uploaded),
        });
        // If this fails, the version stays pending_retry and the maintenance job retries it.
        await saveDriveArchive(result.id, versionId, driveArchive, "Video Archive").catch(() => {});
      });
    }

    scheduleVideoArchiveCleanup();
    scheduleSheetSync(result);
    return NextResponse.json({ task: result });
  } catch (error) {
    if (asset) await deleteReviewVideo(asset).catch(() => {});
    return NextResponse.json({ error: error.message || "Failed to submit video" }, { status: error.status || 500 });
  }
}
