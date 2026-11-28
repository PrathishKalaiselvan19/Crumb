import { connection } from "next/server";
import { SHOP_COLUMNS, type ShopRow } from "@/lib/db";
import { ApiError, dbError } from "@/lib/http";
import { route } from "@/lib/route";
import { SAMPLE_SHOP } from "@/lib/seed";
import { getSupabase } from "@/lib/supabase-server";

/** GET /api/demo/shop: the sample shop the demo uses. */
export const GET = route(async () => {
  await connection(); // always read the database at request time, never at build time

  const { data, error } = await getSupabase()
    .from("shops")
    .select(SHOP_COLUMNS)
    .eq("name", SAMPLE_SHOP.name)
    .eq("is_sample", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw dbError(error, "load the sample shop");
  if (!data) {
    throw new ApiError(404, "sample_shop_missing", "The sample shop does not exist yet. Run `npm run seed` or POST /api/demo/reset.");
  }
  const shop = data as ShopRow;
  return Response.json({
    id: shop.id,
    name: shop.name,
    city: shop.city,
    timezone: shop.timezone,
    currency: shop.currency,
    is_sample: shop.is_sample,
  });
});
