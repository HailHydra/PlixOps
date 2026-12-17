import { getState, mutateState } from "@/lib/store/unified-store";
import { deleteReviewVideo, openReviewVideo } from "@/lib/video/storage";
import {
  archiveApprovedFinalVideo,
  archiveLinkedVideo,
  archiveUploadedVideo,
  logDriveDiagnostic,
  trashArchivedVideo,
  VIDEO_ARCHIVE_RETENTION_DAYS,
} from "@/lib/video/drive-archive";

const DAY_MS = 24 * 60 * 60 * 1000;
const runtime = globalThis.__plixVideoArchiveMaintenance || {
  lastScheduledAt: 0,
  accessTouches: new Map(),
  cleanupTimer: null,
};
globalThis.__plixVideoArchiveMaintenance = runtime;

function lastUsedAt(version) {
  return version.lastAccessedAt ||
    version.driveArchive?.lastAccessedAt ||
    version.submittedAt ||
    version.driveArchive?.archivedAt ||
    null;
}

export async function runVideoArchiveCleanup(now = new Date()) {
  const cutoff = now.getTime() - VIDEO_ARCHIVE_RETENTION_DAYS * DAY_MS;
  let state = await getState();
  const permanentFinals = (state.tasks || []).filter((task) =>
    task.finalVideoUrl && task.finalVideoArchive?.status !== "archived"
  );
  let permanentArchived = 0;
  if (permanentFinals.length) {
    const archivedFinals = new Map();
    for (const task of permanentFinals) {
      const archive = await archiveApprovedFinalVideo({
        taskId: task.id,
        taskTitle: task.title,
        videoUrl: task.finalVideoUrl,
      });
      if (archive.status === "archived") {
        archivedFinals.set(task.id, archive);
        permanentArchived += 1;
      } else if (archive.status !== "invalid_source") {
        const error = new Error(archive.error || "Permanent final-video archive failed.");
        error.code = "GOOGLE_FINAL_ARCHIVE_PENDING";
        logDriveDiagnostic("permanent_final_video_backfill", error, { taskId: task.id });
      }
    }
    if (archivedFinals.size) {
      await mutateState(async ({ tasks }) => {
        for (let index = 0; index < tasks.length; index += 1) {
          const archive = archivedFinals.get(tasks[index].id);
          if (archive) tasks[index] = { ...tasks[index], finalVideoArchive: archive };
        }
        return { permanentArchived: archivedFinals.size };
      }, "Permanent Final Video Archive");
      state = await getState();
    }
  }
  const pending = [];
  for (const task of state.tasks || []) {
    for (const version of task.versions || []) {
      if (["pending_configuration", "pending_retry"].includes(version.driveArchive?.status)) {
        pending.push({ task, version });
      }
    }
  }

  let retriedArchived = 0;
  let retryFailed = 0;
  if (pending.length) {
    const retried = new Map();
    for (const { task, version } of pending) {
      try {
        let driveArchive;
        if (version.videoAsset) {
          driveArchive = await archiveUploadedVideo({
            taskId: task.id,
            taskTitle: task.title,
            version: version.number,
            asset: version.videoAsset,
            openSource: () => openReviewVideo(version.videoAsset),
          });
        } else if (version.videoUrl) {
          driveArchive = await archiveLinkedVideo({
            taskId: task.id,
            taskTitle: task.title,
            version: version.number,
            videoUrl: version.videoUrl,
          });
        }
        if (driveArchive) {
          retried.set(`${task.id}:${version.id}`, driveArchive);
          if (driveArchive.status === "archived") retriedArchived += 1;
          if (driveArchive.status === "pending_retry") {
            retryFailed += 1;
            const retryError = new Error(driveArchive.error || "Video archive retry failed.");
            retryError.code = "GOOGLE_ARCHIVE_RETRY_PENDING";
            logDriveDiagnostic("archive_retry_iteration", retryError, { taskId: task.id, version: version.number });
          }
        }
      } catch (error) {
        retryFailed += 1;
        logDriveDiagnostic("archive_retry_iteration", error, { taskId: task.id, version: version.number });
      }
    }

    if (retried.size) {
      await mutateState(async ({ tasks }) => {
        for (let taskIndex = 0; taskIndex < tasks.length; taskIndex += 1) {
          const task = tasks[taskIndex];
          let latestArchive = task.driveArchive;
          const versions = (task.versions || []).map((version) => {
            const driveArchive = retried.get(`${task.id}:${version.id}`);
            if (!driveArchive) return version;
            if (!latestArchive || Number(version.number) >= Number(latestArchive.version || 0)) {
              latestArchive = { ...driveArchive, version: version.number };
            }
            return { ...version, driveArchive };
          });
          tasks[taskIndex] = { ...task, versions, ...(latestArchive ? { driveArchive: latestArchive } : {}) };
        }
        return { retried: retried.size };
      }, "Video Archive Retry");
      state = await getState();
    }
  }

  const candidates = [];

  for (const task of state.tasks || []) {
    for (const version of task.versions || []) {
      const driveArchive = version.driveArchive;
      const usedAt = lastUsedAt(version);
      if (
        driveArchive?.status === "archived" &&
        driveArchive.fileId &&
        usedAt &&
        new Date(usedAt).getTime() <= cutoff
      ) {
        candidates.push({ taskId: task.id, versionId: version.id, driveArchive, videoAsset: version.videoAsset });
      }
    }
  }

  if (!candidates.length) return { permanentArchived, retried: retriedArchived, retryFailed, cleaned: 0, failed: 0 };

  const results = [];
  for (const candidate of candidates) {
    try {
      await trashArchivedVideo(candidate.driveArchive.fileId);
      if (candidate.videoAsset) await deleteReviewVideo(candidate.videoAsset);
      results.push({ ...candidate, cleaned: true, cleanedAt: now.toISOString() });
    } catch (error) {
      logDriveDiagnostic("archive_retention_cleanup", error, { taskId: candidate.taskId, versionId: candidate.versionId });
      results.push({ ...candidate, cleaned: false, error: error.message || "Cleanup failed" });
    }
  }

  const successful = new Map(
    results.filter((item) => item.cleaned).map((item) => [`${item.taskId}:${item.versionId}`, item])
  );
  if (successful.size) {
    await mutateState(async ({ tasks }) => {
      for (let taskIndex = 0; taskIndex < tasks.length; taskIndex += 1) {
        const task = tasks[taskIndex];
        const versions = (task.versions || []).map((version) => {
          const cleaned = successful.get(`${task.id}:${version.id}`);
          if (!cleaned) return version;
          return {
            ...version,
            localCacheDeletedAt: cleaned.cleanedAt,
            driveArchive: {
              ...version.driveArchive,
              status: "trashed_after_retention",
              trashedAt: cleaned.cleanedAt,
            },
          };
        });
        const currentAssetCleaned = [...successful.values()].find((item) =>
          item.taskId === task.id && item.videoAsset?.key && item.videoAsset.key === task.videoAsset?.key
        );
        const taskArchiveCleaned = [...successful.values()].find((item) =>
          item.taskId === task.id && item.driveArchive?.fileId === task.driveArchive?.fileId
        );
        const taskDriveArchive = taskArchiveCleaned
          ? { ...task.driveArchive, status: "trashed_after_retention", trashedAt: now.toISOString() }
          : task.driveArchive;
        tasks[taskIndex] = {
          ...task,
          versions,
          ...(taskDriveArchive ? { driveArchive: taskDriveArchive } : {}),
          ...(currentAssetCleaned ? {
            videoLink: "",
            videoAsset: { ...task.videoAsset, deletedAt: now.toISOString() },
          } : {}),
        };
      }
      return { cleaned: successful.size };
    }, "Video Archive Retention");
  }

  return {
    permanentArchived,
    retried: retriedArchived,
    retryFailed,
    cleaned: results.filter((item) => item.cleaned).length,
    failed: results.filter((item) => !item.cleaned).length,
  };
}

const IS_CLOUDFLARE_WORKERS = typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";

// On a long-running Node server this keeps a daily timer. On Cloudflare Workers
// timers die with the request, so the daily run comes from the Cron Trigger in
// worker.js (POST /api/maintenance/video-archives) instead.
export function scheduleVideoArchiveCleanup() {
  if (IS_CLOUDFLARE_WORKERS) return;
  if (!runtime.cleanupTimer) {
    runtime.cleanupTimer = setInterval(() => {
      void runVideoArchiveCleanup().catch((error) => {
        logDriveDiagnostic("scheduled_archive_maintenance", error);
      });
    }, DAY_MS);
    runtime.cleanupTimer.unref?.();
  }
  const now = Date.now();
  if (now - runtime.lastScheduledAt < DAY_MS) return;
  runtime.lastScheduledAt = now;
  void runVideoArchiveCleanup().catch((error) => {
    logDriveDiagnostic("scheduled_archive_maintenance", error);
  });
}

export function touchVideoArchiveAccess(taskId, assetKey) {
  const touchKey = `${taskId}:${assetKey}`;
  const now = Date.now();
  if (now - (runtime.accessTouches.get(touchKey) || 0) < 60 * 60 * 1000) return;
  runtime.accessTouches.set(touchKey, now);
  const accessedAt = new Date(now).toISOString();

  void mutateState(async ({ tasks }) => {
    const index = tasks.findIndex((task) => task.id === taskId);
    if (index === -1) return null;
    const task = tasks[index];
    let touchedArchive = null;
    const versions = (task.versions || []).map((version) => {
      if (version.videoAsset?.key !== assetKey) return version;
      touchedArchive = version.driveArchive
        ? { ...version.driveArchive, lastAccessedAt: accessedAt }
        : null;
      return {
        ...version,
        lastAccessedAt: accessedAt,
        ...(touchedArchive ? { driveArchive: touchedArchive } : {}),
      };
    });
    const isCurrentArchive = touchedArchive?.fileId && touchedArchive.fileId === task.driveArchive?.fileId;
    tasks[index] = {
      ...task,
      versions,
      ...(isCurrentArchive ? { driveArchive: { ...touchedArchive, version: task.driveArchive?.version } } : {}),
    };
    return { taskId, assetKey, accessedAt };
  }, "Video Archive Access").catch(() => {});
}

export function touchVideoRevisionAccess(taskId, versionId) {
  const touchKey = `${taskId}:version:${versionId}`;
  const now = Date.now();
  if (now - (runtime.accessTouches.get(touchKey) || 0) < 60 * 60 * 1000) return;
  runtime.accessTouches.set(touchKey, now);
  const accessedAt = new Date(now).toISOString();

  void mutateState(async ({ tasks }) => {
    const index = tasks.findIndex((task) => task.id === taskId);
    if (index === -1) return null;
    const task = tasks[index];
    let touchedArchive = null;
    const versions = (task.versions || []).map((version) => {
      if (version.id !== versionId) return version;
      touchedArchive = version.driveArchive
        ? { ...version.driveArchive, lastAccessedAt: accessedAt }
        : null;
      return {
        ...version,
        lastAccessedAt: accessedAt,
        ...(touchedArchive ? { driveArchive: touchedArchive } : {}),
      };
    });
    const isCurrentArchive = touchedArchive?.fileId && touchedArchive.fileId === task.driveArchive?.fileId;
    tasks[index] = {
      ...task,
      versions,
      ...(isCurrentArchive ? { driveArchive: { ...touchedArchive, version: task.driveArchive?.version } } : {}),
    };
    return { taskId, versionId, accessedAt };
  }, "Video Revision Access").catch(() => {});
}
