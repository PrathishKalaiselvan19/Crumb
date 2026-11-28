import { z } from "zod";
import { getShopOr404, ITEM_COLUMNS, type ItemRow } from "@/lib/db";
import { ApiError, dbError, parseJsonBody, parseQuery, uuid } from "@/lib/http";
import { route } from "@/lib/route";
import { priceCents, toItemResponse } from "@/lib/items";
import { getSupabase } from "@/lib/supabase-server";

/** GET /api/items?shopId=...: the shop's price list. */
export const GET = route(async (request: Request) => {
  const { shopId } = parseQuery(request, z.object({ shopId: uuid() }));
  const supabase = getSupabase();
  await getShopOr404(supabase, shopId);

  const { data, error } = await supabase
    .from("items")
    .select(ITEM_COLUMNS)
    .eq("shop_id", shopId)
    .order("name", { ascending: true });
  if (error) throw dbError(error, "load the price list");

  const now = new Date();
  const items = (data as ItemRow[]).map((row) => toItemResponse(row, now));
  return Response.json({ shopId, currency: "CAD", items });
});

const createSchema = z.object({
  shopId: uuid(),
  name: z.string().trim().min(1).max(80),
  category: z.string().trim().min(1).max(40).nullable().optional(),
  price_cents: priceCents,
});

/** POST /api/items: add an item to the price list. */
export const POST = route(async (request: Request) => {
  const body = await parseJsonBody(request, createSchema);
  const supabase = getSupabase();
  const shop = await getShopOr404(supabase, body.shopId);

  const { data, error } = await supabase
    .from("items")
    .insert({
      shop_id: shop.id,
      name: body.name,
      category: body.category ?? null,
      price_cents: body.price_cents,
      is_sample: shop.is_sample,
    })
    .select(ITEM_COLUMNS)
    .single();
  if (error) {
    if (error.code === "23505") {
      throw new ApiError(409, "item_exists", `"${body.name}" is already on the price list. Update it with PATCH /api/items/:id instead.`);
    }
    throw dbError(error, "add the item");
  }
  return Response.json({ item: toItemResponse(data as ItemRow) }, { status: 201 });
});
