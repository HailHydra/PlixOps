import { getState } from "@/lib/store/unified-store";
import { requireSession } from "@/lib/auth/guard";
import { getReviewVideoPlaybackUrl } from "@/lib/video/storage";
import { touchVideoArchiveAccess } from "@/lib/video/archive-maintenance";

/**
 * Plays a review video: checks the viewer is signed in and the video belongs
 * to the task, then redirects to a short-lived presigned R2 URL. R2 serves the
 * bytes (including range requests for seeking) directly to the browser.
 */
export async function GET(_request, context) {
  try {
    const auth = await requireSession();
    if (auth.response) return auth.response;
    const { id, key } = await context.params;
    const { tasks } = await getState();
    const task = tasks.find((item) => item.id === id);
    if (!task) return new Response(null, { status: 404 });

    const asset = [task.videoAsset, ...(task.versions || []).map((item) => item.videoAsset)].find(
      (item) => item?.key === key && !item.deletedAt
    );
    if (!asset) return new Response(null, { status: 404 });
    touchVideoArchiveAccess(id, key);

    return new Response(null, {
      status: 302,
      headers: {
        Location: await getReviewVideoPlaybackUrl(asset),
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
