import { ENGAGEMENT_PHOTO_CONTENT_TYPES, ENGAGEMENT_PHOTO_MAX_BYTES, isEngagementPhotoContentType } from "./photo";

// Leave room below the hosted request limit, even on installations allowing 5 MiB.
export const PORTAL_PHOTO_BYTES = Math.min(3.5 * 1024 * 1024, ENGAGEMENT_PHOTO_MAX_BYTES);

/** `comments`: the campaign stopped taking them. `campaign`: nothing public answers at this address now. */
export type ClosedAnswer = "comments" | "campaign";

/** What a public route's refusal says about the campaign. Ask only when the reply was the route's own JSON. */
export function closedAnswer(status: number): ClosedAnswer | undefined {
  return status === 403 ? "comments" : status === 404 ? "campaign" : undefined;
}

type PhotoUpload =
  | { ok: true; path: string; mime: string; size: number }
  | { ok: false; photoError: "unreadable" | "tooLarge" | "failed"; serverMessage: string | null; closed?: ClosedAnswer };

/**
 * Shrink a photo that is over the limit. Returns null when this browser cannot
 * shrink it, and throws when the file itself cannot be decoded.
 */
async function shrinkPhoto(file: File, limit: number, accept: readonly string[]): Promise<File | null> {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context || typeof createImageBitmap !== "function") return null;
  let image: ImageBitmap;
  try {
    image = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch (error) {
    // A browser that does not know the orientation option refuses the call, not the photo.
    if (error instanceof TypeError) return null;
    throw error;
  }
  try {
    const type = accept.includes("image/jpeg") ? "image/jpeg" : file.type;
    const scale = Math.min(1, 2400 / Math.max(image.width, image.height));
    for (let attempt = 0; attempt < 6; attempt++) {
      const ratio = scale * Math.pow(0.75, attempt);
      canvas.width = Math.max(1, Math.round(image.width * ratio));
      canvas.height = Math.max(1, Math.round(image.height * ratio));
      if (type === "image/jpeg") {
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
      }
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, attempt ? 0.8 : 0.9));
      // A browser that cannot write WebP returns PNG, which this question may also accept.
      if (!blob?.size || !accept.includes(blob.type)) return null;
      if (blob.size <= limit) return new File([blob], file.name, { type: blob.type });
    }
    return null;
  } finally {
    image.close();
  }
}

/** A photo within the limit is sent as it is. The server removes metadata and applies orientation to every photo. */
export async function uploadPortalPhoto(
  shareToken: string,
  file: File,
  options: { maxBytes?: number; accept?: readonly string[]; headers?: Record<string, string> } = {}
): Promise<PhotoUpload> {
  const unreadable = { ok: false, photoError: "unreadable", serverMessage: null } as const;
  const tooLarge = { ok: false, photoError: "tooLarge", serverMessage: null } as const;
  if (!isEngagementPhotoContentType(file.type)) return unreadable;
  const limit = Math.min(options.maxBytes ?? PORTAL_PHOTO_BYTES, PORTAL_PHOTO_BYTES);
  let photo: File | null = file;
  if (file.size > limit) {
    try {
      photo = await shrinkPhoto(file, limit, options.accept ?? Object.keys(ENGAGEMENT_PHOTO_CONTENT_TYPES));
    } catch {
      return unreadable;
    }
  }
  if (!photo) return tooLarge;

  const response = await fetch(`/api/engage/${shareToken}/photo-upload`, {
    method: "POST",
    headers: { ...options.headers, "content-type": photo.type },
    body: photo,
  });
  if (response.status === 413) return tooLarge;
  if (response.status === 415) return unreadable;
  const payload = await response.json().catch(() => null);
  if (!response.ok || typeof payload?.photoPath !== "string" || !payload.photoPath) {
    const serverMessage = typeof payload?.error === "string" ? payload.error : null;
    return { ok: false, photoError: "failed", serverMessage, closed: serverMessage === null ? undefined : closedAnswer(response.status) };
  }
  return { ok: true, path: payload.photoPath, mime: photo.type, size: photo.size };
}
