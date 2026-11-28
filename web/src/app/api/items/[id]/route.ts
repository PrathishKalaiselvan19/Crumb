import { z } from "zod";
import { ITEM_COLUMNS, type ItemRow } from "@/lib/db";
import { ApiError, dbError, parseJsonBody, uuid } from "@/lib/http";
import { route } from "@/lib/route";
import { priceCents, toItemResponse } from "@/lib/items";
import { getSupabase } from "@/lib/supabase-server";

const patchSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    category: z.string().trim().min(1).max(40).nullable().optional(),
    price_cents: priceCents.optional(),
    is_active: z.boolean().optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), {
    message: "Send at least one of: name, category, price_cents, is_active.",
  });

/** PATCH /api/items/:id: update an item. Changing price_cents stamps price_updated_at. */
export const PATCH = route(async (request: Request, ctx: RouteContext<"/api/items/[id]">) => {
  const { id } = await ctx.params;
  if (!uuid().safeParse(id).success) {
    throw new ApiError(400, "validation_error", "The item id in the URL is not a valid id (UUID).");
  }
  const body = await parseJsonBody(request, patchSchema);

  const update: Record<string, unknown> = {};
  for (const key of ["name", "category", "price_cents", "is_active"] as const) {
    if (body[key] !== undefined) update[key] = body[key];
  }

  const { data, error } = await getSupabase()
    .from("items")
    .update(update)
    .eq("id", id)
    .select(ITEM_COLUMNS)
    .maybeSingle();
  if (error) {
    if (error.code === "23505") {
      throw new ApiError(409, "item_exists", "Another item on this price list already has that name.");
    }
    throw dbError(error, "update the item");
  }
  if (!data) throw new ApiError(404, "item_not_found", "No item exists with that id.");
  return Response.json({ item: toItemResponse(data as ItemRow) });
});
