import { ENGAGEMENT_PHOTO_MAX_BYTES, isEngagementPhotoContentType } from "./photo";

// Leave room below the hosted request limit, even on installations allowing 5 MiB.
export const PORTAL_PHOTO_BYTES = Math.min(3.5 * 1024 * 1024, ENGAGEMENT_PHOTO_MAX_BYTES);

type PhotoUpload =
  | { ok: true; path: string; mime: string; size: number }
  | { ok: false; photoError: "unreadable" | "tooLarge" | "failed"; serverMessage: string | null };

/** Draw oriented pixels only. Even a small original may carry GPS or other private metadata. */
async function encodePhoto(file: File, limit: number, allowJpeg: boolean): Promise<File | null> {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context || !image.width || !image.height) throw new Error("Cannot decode image");
    const scale = Math.min(1, 2400 / Math.max(image.width, image.height));
    for (let attempt = 0; attempt < 6; attempt++) {
      const ratio = scale * Math.pow(0.75, attempt);
      canvas.width = Math.max(1, Math.round(image.width * ratio));
      canvas.height = Math.max(1, Math.round(image.height * ratio));
      const type = allowJpeg && (file.size > limit || attempt > 0) ? "image/jpeg" : file.type;
      if (type === "image/jpeg") {
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
      }
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, attempt ? 0.8 : 0.9));
      if (!blob?.size || blob.type !== type) throw new Error("Cannot encode image");
      if (blob.size <= limit) return new File([blob], file.name, { type });
    }
    return null;
  } finally {
    image.close();
  }
}

export async function uploadPortalPhoto(
  shareToken: string,
  file: File,
  options: { maxBytes?: number; allowJpeg?: boolean; headers?: Record<string, string> } = {}
): Promise<PhotoUpload> {
  const unreadable = { ok: false, photoError: "unreadable", serverMessage: null } as const;
  const tooLarge = { ok: false, photoError: "tooLarge", serverMessage: null } as const;
  if (!isEngagementPhotoContentType(file.type)) return unreadable;
  let photo: File | null;
  try {
    photo = await encodePhoto(file, Math.min(options.maxBytes ?? PORTAL_PHOTO_BYTES, PORTAL_PHOTO_BYTES), options.allowJpeg ?? true);
  } catch {
    return unreadable;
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
    return { ok: false, photoError: "failed", serverMessage: typeof payload?.error === "string" ? payload.error : null };
  }
  return { ok: true, path: payload.photoPath, mime: photo.type, size: photo.size };
}
