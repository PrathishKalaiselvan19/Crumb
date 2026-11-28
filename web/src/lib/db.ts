import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError, dbError } from "./http";

/** Row shapes, matching supabase/schema.sql. */
export type ShopRow = {
  id: string;
  name: string;
  city: string | null;
  currency: "CAD";
  timezone: string;
  is_sample: boolean;
};

export type ItemRow = {
  id: string;
  shop_id: string;
  name: string;
  category: string | null;
  price_cents: number | null;
  price_updated_at: string | null;
  currency: "CAD";
  is_active: boolean;
  is_sample: boolean;
  created_at: string;
  updated_at: string;
};

export type WasteLogRow = {
  id: string;
  shop_id: string;
  item_id: string | null;
  item_name: string;
  quantity: number | null;
  unit_price_cents: number | null;
  total_cost_cents: number | null;
  currency: "CAD";
  ai_confidence: number | null;
  photo_path: string | null;
  confirmed_by_person: boolean;
  confirmed_at: string | null;
  duplicate_of: string | null;
  logged_at: string;
  is_sample: boolean;
  created_at: string;
};

export const SHOP_COLUMNS = "id, name, city, currency, timezone, is_sample";
export const ITEM_COLUMNS =
  "id, shop_id, name, category, price_cents, price_updated_at, currency, is_active, is_sample, created_at, updated_at";
export const LOG_COLUMNS =
  "id, shop_id, item_id, item_name, quantity, unit_price_cents, total_cost_cents, currency, ai_confidence, photo_path, confirmed_by_person, confirmed_at, duplicate_of, logged_at, is_sample, created_at";

/** Loads a shop or throws 404. */
export async function getShopOr404(supabase: SupabaseClient, shopId: string): Promise<ShopRow> {
  const { data, error } = await supabase.from("shops").select(SHOP_COLUMNS).eq("id", shopId).maybeSingle();
  if (error) throw dbError(error, "load the shop");
  if (!data) throw new ApiError(404, "shop_not_found", "No shop exists with that id.");
  return data as ShopRow;
}

/** Postgres numeric comes back as a string from PostgREST. */
export function toNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}
