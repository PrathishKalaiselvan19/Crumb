import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getShopOr404, LOG_COLUMNS, toNumberOrNull, type WasteLogRow } from "@/lib/db";
import { findDuplicates } from "@/lib/duplicates";
import { ApiError, dbError, parseJsonBody, uuid } from "@/lib/http";
import { route } from "@/lib/route";
import { getSupabase } from "@/lib/supabase-server";
import { sumKnownOrZero } from "@/lib/sum";

const lineSchema = z.object({
  item_id: uuid().nullable(),
  item_name: z.string().trim().min(1).max(80),
  quantity: z.number().int({ message: "Must be a whole number." }).positive().max(10_000).nullable(),
  unit_cost_cents: z.number().int({ message: "Must be a whole number of cents." }).min(0).max(1_000_000).nullable(),
  confidence: z.number().min(0).max(1).nullable().optional(),
});

const bodySchema = z
  .object({
    shopId: uuid(),
    photoPath: z
      .string()
      .regex(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|heic)$/, { message: "Use the photoPath returned by /api/log-photo." })
      .nullable()
      .optional(),
    lines: z.array(lineSchema).min(1, { message: "Send at least one line." }).max(50),
  })
  .refine((b) => !b.photoPath || b.photoPath.startsWith(`${b.shopId}/`), {
    message: "photoPath belongs to a different shop.",
    path: ["photoPath"],
  });

/**
 * POST /api/confirm-log
 * Saves the lines staff confirmed. All lines are written in ONE insert, so
 * either every line is saved or none is. Possible duplicates are still saved,
 * with duplicate_of set, and flagged in the response.
 */
export const POST = route(async (request: Request) => {
  const body = await parseJsonBody(request, bodySchema);
  const supabase = getSupabase();
  const shop = await getShopOr404(supabase, body.shopId);
  const photoPath = body.photoPath ?? null;

  // Every item_id must be on this shop's price list.
  const itemIds = [...new Set(body.lines.map((l) => l.item_id).filter((id): id is string => id !== null))];
  if (itemIds.length > 0) {
    const { data, error } = await supabase.from("items").select("id").eq("shop_id", shop.id).in("id", itemIds);
    if (error) throw dbError(error, "check the items");
    const found = new Set((data ?? []).map((r) => r.id as string));
    const missing = itemIds.filter((id) => !found.has(id));
    if (missing.length > 0) {
      throw new ApiError(400, "unknown_item", "Some item_id values are not on this shop's price list.", { item_ids: missing });
    }
  }

  const now = new Date();
  const duplicates = await findDuplicates(supabase, shop.id, photoPath, body.lines, now);

  const rows = body.lines.map((line, i) => ({
    id: randomUUID(),
    shop_id: shop.id,
    item_id: line.item_id,
    item_name: line.item_name,
    quantity: line.quantity,
    unit_price_cents: line.unit_cost_cents,
    ai_confidence: line.confidence ?? null,
    photo_path: photoPath,
    confirmed_by_person: true,
    confirmed_at: now.toISOString(),
    logged_at: now.toISOString(),
    duplicate_of: duplicates[i]?.duplicate_of ?? null,
    is_sample: shop.is_sample,
  }));

  const { data, error } = await supabase.from("waste_logs").insert(rows).select(LOG_COLUMNS);
  if (error) throw dbError(error, "save the waste log");
  if (!data || data.length !== rows.length) {
    throw new ApiError(500, "database_error", "The database did not confirm the save. Please check today's log before retrying.");
  }

  const saved = (data as WasteLogRow[]).map((row) => {
    const index = rows.findIndex((r) => r.id === row.id);
    return {
      id: row.id,
      item_id: row.item_id,
      item_name: row.item_name,
      quantity: row.quantity,
      unit_cost_cents: row.unit_price_cents,
      total_cost_cents: row.total_cost_cents,
      confidence: toNumberOrNull(row.ai_confidence),
      photo_path: row.photo_path,
      confirmed_by_person: row.confirmed_by_person,
      confirmed_at: row.confirmed_at,
      duplicate_of: row.duplicate_of,
      duplicate_reason: duplicates[index]?.reason ?? null,
      is_sample: row.is_sample,
    };
  });

  const counted = saved.filter((s) => s.duplicate_of === null);
  return Response.json(
    {
      saved: saved.length,
      possibleDuplicate: saved.some((s) => s.duplicate_of !== null),
      logs: saved,
      total_cost_cents: sumKnownOrZero(counted.map((s) => s.total_cost_cents)),
      total_is_complete: counted.every((s) => s.total_cost_cents !== null),
    },
    { status: 201 },
  );
});
