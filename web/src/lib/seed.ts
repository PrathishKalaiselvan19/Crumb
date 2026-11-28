import "server-only";

import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ITEM_COLUMNS, type ItemRow } from "./db";
import { dbError } from "./http";
import { PHOTOS_BUCKET } from "./supabase-server";
import { lastLocalDays, localDateTime, SHOP_TIMEZONE } from "./time";

/**
 * Demo data for judges: one sample shop, its price list and 3 weeks of
 * confirmed waste logs ending today. Everything is is_sample = true.
 *
 * Safe to re-run: it finds the sample shop by name, resets its price list to
 * the values below, deletes ALL of its waste logs (and uploaded photos) and
 * inserts the same logs again, dated relative to today. Other shops are
 * never touched.
 */

export const SAMPLE_SHOP = { name: "Maple Street Bakery", city: "Kitchener-Waterloo" } as const;

/**
 * Unit COST to the café in CAD cents, plus assumed daily production and base
 * waste rate (used only to generate realistic quantities; not stored).
 */
export const SEED_ITEMS = [
  { name: "Croissant", category: "Pastry", price_cents: 95, perDay: 60, wasteRate: 0.1, priceAgeDays: 12 },
  { name: "Blueberry Muffin", category: "Pastry", price_cents: 85, perDay: 30, wasteRate: 0.05, priceAgeDays: 12 },
  { name: "Plain Bagel", category: "Bread", price_cents: 45, perDay: 36, wasteRate: 0.04, priceAgeDays: 30 },
  // Price last updated 124 days ago, so it shows as stale (> 90 days).
  { name: "Sourdough Loaf", category: "Bread", price_cents: 320, perDay: 14, wasteRate: 0.04, priceAgeDays: 124 },
  { name: "Chocolate Chip Cookie", category: "Pastry", price_cents: 40, perDay: 40, wasteRate: 0.04, priceAgeDays: 30 },
  { name: "Scone", category: "Pastry", price_cents: 70, perDay: 20, wasteRate: 0.05, priceAgeDays: 45 },
  { name: "Cinnamon Bun", category: "Pastry", price_cents: 115, perDay: 18, wasteRate: 0.05, priceAgeDays: 45 },
  { name: "Turkey Sandwich", category: "Lunch", price_cents: 425, perDay: 24, wasteRate: 0.1, priceAgeDays: 20 },
  { name: "Garden Salad", category: "Lunch", price_cents: 390, perDay: 12, wasteRate: 0.06, priceAgeDays: 20 },
  { name: "Soup of the Day", category: "Lunch", price_cents: 180, perDay: 30, wasteRate: 0.05, priceAgeDays: 60 },
] as const;

const DAYS = 21;
const MONDAY_MULTIPLIER = 1.6;
const OTHER_DAY_MULTIPLIER = 0.9;

export type SeedSummary = {
  shop_id: string;
  shop_name: string;
  items: number;
  logs: number;
  days: number;
  waste_percent_of_production: number;
  total_cost_cents_known: number;
  special: {
    unknown_quantity_log_id: string;
    duplicate_log_id: string;
    duplicate_of_log_id: string;
    stale_price_item: string;
  };
  photos_removed: number;
};

export async function seedDemoData(supabase: SupabaseClient, now: Date = new Date()): Promise<SeedSummary> {
  // 1. The sample shop.
  const { data: shops, error: shopError } = await supabase
    .from("shops")
    .select("id")
    .eq("name", SAMPLE_SHOP.name)
    .eq("is_sample", true)
    .order("created_at", { ascending: true })
    .limit(1);
  if (shopError) throw dbError(shopError, "find the sample shop");

  let shopId = shops?.[0]?.id as string | undefined;
  if (!shopId) {
    const { data, error } = await supabase
      .from("shops")
      .insert({ name: SAMPLE_SHOP.name, city: SAMPLE_SHOP.city, is_sample: true })
      .select("id")
      .single();
    if (error) throw dbError(error, "create the sample shop");
    shopId = data.id as string;
  } else {
    const { error } = await supabase.from("shops").update({ city: SAMPLE_SHOP.city }).eq("id", shopId);
    if (error) throw dbError(error, "update the sample shop");
  }

  // 2. Clear its waste logs first (so deleting extra items below is clean).
  const { error: deleteLogsError } = await supabase.from("waste_logs").delete().eq("shop_id", shopId);
  if (deleteLogsError) throw dbError(deleteLogsError, "clear the sample shop's waste logs");

  // 3. Remove photos uploaded during demos.
  const photosRemoved = await removeShopPhotos(supabase, shopId);

  // 4. Reset the price list: update seed items, add missing ones, remove extras.
  const { data: existingItems, error: itemsError } = await supabase
    .from("items")
    .select(ITEM_COLUMNS)
    .eq("shop_id", shopId);
  if (itemsError) throw dbError(itemsError, "load the sample price list");
  const existing = (existingItems ?? []) as ItemRow[];

  const itemRows = SEED_ITEMS.map((seed) => {
    const match = existing.find((e) => e.name.toLowerCase() === seed.name.toLowerCase());
    return {
      id: match?.id ?? randomUUID(),
      shop_id: shopId,
      name: seed.name,
      category: seed.category,
      price_cents: seed.price_cents,
      price_updated_at: new Date(now.getTime() - seed.priceAgeDays * 86_400_000).toISOString(),
      is_active: true,
      is_sample: true,
    };
  });

  const extraIds = existing.filter((e) => !itemRows.some((r) => r.id === e.id)).map((e) => e.id);
  if (extraIds.length > 0) {
    const { error } = await supabase.from("items").delete().in("id", extraIds);
    if (error) throw dbError(error, "remove extra demo items");
  }
  const { error: upsertError } = await supabase.from("items").upsert(itemRows, { onConflict: "id" });
  if (upsertError) throw dbError(upsertError, "save the sample price list");

  // 5. Generate 3 weeks of confirmed logs, deterministic for a given day.
  const random = mulberry32(12_3); // SDG 12.3
  const days = lastLocalDays(DAYS, now, SHOP_TIMEZONE);
  type LogInsert = {
    id: string;
    shop_id: string;
    item_id: string;
    item_name: string;
    quantity: number | null;
    unit_price_cents: number;
    ai_confidence: number | null;
    photo_path: null;
    confirmed_by_person: true;
    confirmed_at: string;
    duplicate_of: string | null;
    logged_at: string;
    is_sample: true;
  };
  const logs: LogInsert[] = [];
  let produced = 0;
  let wasted = 0;

  days.forEach((day, index) => {
    const isToday = index === days.length - 1;
    const isMonday = day.weekday === "Monday";
    const multiplier = isMonday ? MONDAY_MULTIPLIER : OTHER_DAY_MULTIPLIER;

    // Most days are logged at closing. Today is logged during the day, before now.
    let loggedAt = localDateTime(day.start, 18, Math.floor(random() * 50));
    if (isToday) {
      const latest = new Date(now.getTime() - 15 * 60_000);
      const opening = localDateTime(day.start, 7, 30);
      if (latest <= opening) return; // too early in the day for any logs
      loggedAt = new Date(opening.getTime() + (latest.getTime() - opening.getTime()) * 0.8);
    }

    for (const seed of SEED_ITEMS) {
      produced += seed.perDay;
      const expected = seed.perDay * seed.wasteRate * multiplier * (0.7 + random() * 0.6);
      const quantity = Math.round(expected);
      if (quantity <= 0) continue;
      wasted += quantity;
      const item = itemRows.find((r) => r.name === seed.name)!;
      const manual = random() < 0.1;
      logs.push({
        id: randomUUID(),
        shop_id: shopId!,
        item_id: item.id,
        item_name: item.name,
        quantity,
        unit_price_cents: seed.price_cents,
        ai_confidence: manual ? null : Math.round((0.72 + random() * 0.26) * 1000) / 1000,
        photo_path: null,
        confirmed_by_person: true,
        confirmed_at: new Date(loggedAt.getTime() + 2 * 60_000).toISOString(),
        duplicate_of: null,
        logged_at: loggedAt.toISOString(),
        is_sample: true,
      });
    }
  });

  // 6. Deliberate edge cases.
  // (a) Unknown quantity: soup, 3 days ago. Kept in the data, never counted as 0.
  const soupDay = days[days.length - 4];
  const soup = itemRows.find((r) => r.name === "Soup of the Day")!;
  const unknownLog: LogInsert = {
    id: randomUUID(),
    shop_id: shopId,
    item_id: soup.id,
    item_name: soup.name,
    quantity: null,
    unit_price_cents: soup.price_cents,
    ai_confidence: 0.42,
    photo_path: null,
    confirmed_by_person: true,
    confirmed_at: localDateTime(soupDay.start, 19, 5).toISOString(),
    duplicate_of: null,
    logged_at: localDateTime(soupDay.start, 19, 3).toISOString(),
    is_sample: true,
  };
  logs.push(unknownLog);

  // (b) Possible duplicate: the same croissant log entered twice, 2 minutes apart, 2 days ago.
  const dupDay = days[days.length - 3];
  const croissant = itemRows.find((r) => r.name === "Croissant")!;
  const originalLog =
    logs.find((l) => l.item_id === croissant.id && sameLocalDay(l.logged_at, dupDay.start, dupDay.end)) ?? logs[0];
  const duplicateLog: LogInsert = {
    ...originalLog,
    id: randomUUID(),
    confirmed_at: new Date(new Date(originalLog.confirmed_at).getTime() + 2 * 60_000).toISOString(),
    logged_at: new Date(new Date(originalLog.logged_at).getTime() + 2 * 60_000).toISOString(),
    duplicate_of: originalLog.id,
  };
  logs.push(duplicateLog);

  // 7. One insert = one statement, so it either all saves or nothing does.
  const { error: insertError } = await supabase.from("waste_logs").insert(logs);
  if (insertError) throw dbError(insertError, "insert the sample waste logs");

  const counted = logs.filter((l) => l.duplicate_of === null);
  return {
    shop_id: shopId,
    shop_name: SAMPLE_SHOP.name,
    items: itemRows.length,
    logs: logs.length,
    days: DAYS,
    waste_percent_of_production: produced > 0 ? Math.round((wasted / produced) * 1000) / 10 : 0,
    total_cost_cents_known: counted.reduce((a, l) => a + (l.quantity === null ? 0 : l.quantity * l.unit_price_cents), 0),
    special: {
      unknown_quantity_log_id: unknownLog.id,
      duplicate_log_id: duplicateLog.id,
      duplicate_of_log_id: originalLog.id,
      stale_price_item: "Sourdough Loaf",
    },
    photos_removed: photosRemoved,
  };
}

/** Deletes everything under `<shopId>/` in the photos bucket. Returns how many. */
async function removeShopPhotos(supabase: SupabaseClient, shopId: string): Promise<number> {
  let removed = 0;
  for (;;) {
    const { data, error } = await supabase.storage.from(PHOTOS_BUCKET).list(shopId, { limit: 1000 });
    if (error) throw dbError({ message: error.message }, "list the sample shop's photos");
    const paths = (data ?? []).filter((f) => f.id !== null).map((f) => `${shopId}/${f.name}`);
    if (paths.length === 0) return removed;
    const { error: removeError } = await supabase.storage.from(PHOTOS_BUCKET).remove(paths);
    if (removeError) throw dbError({ message: removeError.message }, "remove the sample shop's photos");
    removed += paths.length;
  }
}

function sameLocalDay(iso: string, start: Date, end: Date): boolean {
  const t = new Date(iso).getTime();
  return t >= start.getTime() && t < end.getTime();
}

/** Small deterministic random number generator, so the seed is the same every run. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
