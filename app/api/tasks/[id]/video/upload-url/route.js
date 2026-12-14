import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/guard";
import { createReviewUpload } from "@/lib/video/storage";

/**
 * Returns a short-lived presigned URL for uploading a review video straight
 * from the browser to R2. The file never passes through the app server.
 * Body: { type, size }
 */
export async function POST(request) {
  try {
    const auth = await requireSession(["edit", "video"]);
    if (auth.response) return auth.response;

    const body = await request.json().catch(() => ({}));
    const upload = await createReviewUpload({ type: body.type, size: body.size });
    return NextResponse.json(upload);
  } catch (error) {
    return NextResponse.json({ error: error.message || "Could not start upload" }, { status: error.status || 500 });
  }
}
