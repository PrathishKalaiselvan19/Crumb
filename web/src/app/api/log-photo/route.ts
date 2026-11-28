import { randomUUID } from "node:crypto";
import { identifyFood } from "@/lib/ai/vision";
import { getShopOr404, ITEM_COLUMNS, type ItemRow } from "@/lib/db";
import { buildDraftLines } from "@/lib/draft";
import { ApiError, dbError, uuid } from "@/lib/http";
import { route } from "@/lib/route";
import { detectPhotoType, ImageUnreadableError, MAX_PHOTO_BYTES, prepareImageForVision } from "@/lib/image";
import { getSupabase, PHOTOS_BUCKET } from "@/lib/supabase-server";

// Upload + up to two 20 s AI attempts.
export const maxDuration = 60;

/**
 * POST /api/log-photo (multipart/form-data: shopId, photo)
 * Uploads the photo, asks the vision AI what is in it, matches the items to
 * the price list and returns a DRAFT. Nothing is saved to waste_logs here;
 * staff review the draft and send it to /api/confirm-log.
 */
export const POST = route(async (request: Request) => {
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (declaredLength > MAX_PHOTO_BYTES + 512 * 1024) {
    throw new ApiError(413, "photo_too_large", "The photo must be 10 MB or smaller.");
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new ApiError(400, "invalid_form", "Send multipart/form-data with the fields shopId and photo.");
  }

  const shopId = form.get("shopId");
  if (typeof shopId !== "string" || !uuid().safeParse(shopId).success) {
    throw new ApiError(400, "validation_error", "shopId must be a valid id (UUID).", [{ path: "shopId", message: "Required UUID." }]);
  }
  const photo = form.get("photo");
  if (!(photo instanceof Blob)) {
    throw new ApiError(400, "validation_error", "photo must be an image file.", [{ path: "photo", message: "Required file." }]);
  }
  if (photo.size === 0) throw new ApiError(400, "validation_error", "The photo is empty.");
  if (photo.size > MAX_PHOTO_BYTES) throw new ApiError(413, "photo_too_large", "The photo must be 10 MB or smaller.");

  const bytes = Buffer.from(await photo.arrayBuffer());
  const type = detectPhotoType(bytes);
  if (!type) {
    throw new ApiError(415, "unsupported_photo_type", "The photo must be a JPEG, PNG, WebP or HEIC image.");
  }

  const supabase = getSupabase();
  await getShopOr404(supabase, shopId);

  const { data: items, error: itemsError } = await supabase
    .from("items")
    .select(ITEM_COLUMNS)
    .eq("shop_id", shopId)
    .eq("is_active", true);
  if (itemsError) throw dbError(itemsError, "load the price list");
  const priceList = items as ItemRow[];

  // Shrink first, so an unreadable photo is rejected before anything is stored.
  let imageDataUrl: string;
  try {
    imageDataUrl = await prepareImageForVision(bytes, type);
  } catch (error) {
    if (error instanceof ImageUnreadableError) throw new ApiError(422, "photo_unreadable", error.message);
    throw error;
  }

  const photoPath = `${shopId}/${randomUUID()}.${type.ext}`;
  const { error: uploadError } = await supabase.storage
    .from(PHOTOS_BUCKET)
    .upload(photoPath, bytes, { contentType: type.mime, upsert: false });
  if (uploadError) {
    console.error("[crumb] Photo upload failed:", uploadError.message);
    throw new ApiError(500, "storage_error", "The photo could not be stored. Nothing was saved. Please try again.");
  }

  let result;
  try {
    result = await identifyFood(imageDataUrl);
  } catch (error) {
    // No draft means the photo would be orphaned: remove it (best effort).
    await supabase.storage.from(PHOTOS_BUCKET).remove([photoPath]).catch(() => undefined);
    throw error;
  }

  const lines = buildDraftLines(result.value, priceList);
  return Response.json({
    photoPath,
    lines,
    ai: { model: result.model, ms: result.ms, attempts: result.attempts.length },
    warnings: [
      ...(lines.length === 0 ? ["No food was recognised in the photo. Add the items by hand."] : []),
      ...(lines.some((l) => l.item_id === null) ? ["Some items are not on the price list, so their cost is unknown."] : []),
      ...(lines.some((l) => l.quantity === null) ? ["Some counts are uncertain. Please enter them."] : []),
    ],
  });
});
