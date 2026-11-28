import { z } from "zod";
import { getShopOr404, LOG_COLUMNS, toNumberOrNull, type WasteLogRow } from "@/lib/db";
import { dbError, parseQuery, uuid } from "@/lib/http";
import { route } from "@/lib/route";
import { getSupabase, PHOTOS_BUCKET } from "@/lib/supabase-server";
import { sumKnownOrZero } from "@/lib/sum";
import { localDay } from "@/lib/time";

/** Signed photo links last this long. */
const PHOTO_URL_SECONDS = 10 * 60;

/**
 * GET /api/logs/today?shopId=...
 * Today's confirmed logs (America/Toronto calendar day), newest first.
 * Duplicates are listed but left out of the totals.
 */
export const GET = route(async (request: Request) => {
  const { shopId } = parseQuery(request, z.object({ shopId: uuid() }));
  const supabase = getSupabase();
  const shop = await getShopOr404(supabase, shopId);
  const today = localDay(new Date(), shop.timezone);

  const { data, error } = await supabase
    .from("waste_logs")
    .select(LOG_COLUMNS)
    .eq("shop_id", shop.id)
    .eq("confirmed_by_person", true)
    .gte("logged_at", today.start.toISOString())
    .lt("logged_at", today.end.toISOString())
    .order("logged_at", { ascending: false });
  if (error) throw dbError(error, "load today's logs");
  const rows = data as WasteLogRow[];

  // One signed URL per photo (several lines can share a photo).
  const paths = [...new Set(rows.map((r) => r.photo_path).filter((p): p is string => p !== null))];
  const urls = new Map<string, string>();
  const warnings: string[] = [];
  if (paths.length > 0) {
    const { data: signed, error: signError } = await supabase.storage
      .from(PHOTOS_BUCKET)
      .createSignedUrls(paths, PHOTO_URL_SECONDS);
    if (signError) {
      warnings.push("Photo links could not be created right now.");
    } else {
      for (const s of signed ?? []) if (s.path && s.signedUrl && !s.error) urls.set(s.path, s.signedUrl);
    }
  }

  const logs = rows.map((r) => ({
    id: r.id,
    item_id: r.item_id,
    item_name: r.item_name,
    quantity: r.quantity,
    unit_cost_cents: r.unit_price_cents,
    total_cost_cents: r.total_cost_cents,
    confidence: toNumberOrNull(r.ai_confidence),
    photo_path: r.photo_path,
    photo_url: r.photo_path ? (urls.get(r.photo_path) ?? null) : null,
    logged_at: r.logged_at,
    confirmed_at: r.confirmed_at,
    duplicate_of: r.duplicate_of,
    is_duplicate: r.duplicate_of !== null,
    is_sample: r.is_sample,
  }));

  const counted = logs.filter((l) => !l.is_duplicate);
  return Response.json({
    shopId: shop.id,
    date: today.date,
    timezone: shop.timezone,
    currency: "CAD",
    logs,
    totals: {
      total_cost_cents: sumKnownOrZero(counted.map((l) => l.total_cost_cents)),
      total_is_complete: counted.every((l) => l.total_cost_cents !== null),
      log_count: counted.length,
      unknown_count: counted.filter((l) => l.total_cost_cents === null).length,
      duplicates_excluded: logs.length - counted.length,
    },
    photo_url_expires_in_seconds: PHOTO_URL_SECONDS,
    warnings,
  });
});
