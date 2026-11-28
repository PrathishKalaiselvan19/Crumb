import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { dbError } from "./http";
import { normalizeName } from "./matching";

/** A confirmed log within this window with the same item and quantity is a possible duplicate. */
export const DUPLICATE_WINDOW_MS = 5 * 60 * 1000;

export type LineForDuplicateCheck = { item_id: string | null; item_name: string; quantity: number | null };

type ExistingLog = {
  id: string;
  item_id: string | null;
  item_name: string;
  quantity: number | null;
  duplicate_of: string | null;
  photo_path: string | null;
};

export type DuplicateMatch = {
  duplicate_of: string;
  reason: "same_photo" | "same_item_and_quantity_within_5_minutes";
};

/**
 * For each line, finds an earlier confirmed log it probably repeats:
 *   1. the same photo was already confirmed, or
 *   2. the same item with the same quantity was confirmed in the last 5 minutes.
 * Points at the original log (never at another duplicate).
 */
export async function findDuplicates(
  supabase: SupabaseClient,
  shopId: string,
  photoPath: string | null,
  lines: LineForDuplicateCheck[],
  now: Date,
): Promise<Array<DuplicateMatch | null>> {
  const columns = "id, item_id, item_name, quantity, duplicate_of, photo_path";

  let samePhoto: ExistingLog[] = [];
  if (photoPath) {
    const { data, error } = await supabase
      .from("waste_logs")
      .select(columns)
      .eq("shop_id", shopId)
      .eq("photo_path", photoPath)
      .eq("confirmed_by_person", true)
      .order("confirmed_at", { ascending: true });
    if (error) throw dbError(error, "check for duplicates");
    samePhoto = (data ?? []) as ExistingLog[];
  }

  const { data: recentData, error: recentError } = await supabase
    .from("waste_logs")
    .select(columns)
    .eq("shop_id", shopId)
    .eq("confirmed_by_person", true)
    .gte("confirmed_at", new Date(now.getTime() - DUPLICATE_WINDOW_MS).toISOString())
    .order("confirmed_at", { ascending: true });
  if (recentError) throw dbError(recentError, "check for duplicates");
  const recent = (recentData ?? []) as ExistingLog[];

  return lines.map((line) => {
    if (samePhoto.length > 0) {
      const original = samePhoto.find((e) => sameItem(e, line)) ?? samePhoto[0];
      return { duplicate_of: original.duplicate_of ?? original.id, reason: "same_photo" };
    }
    const repeat = recent.find((e) => sameItem(e, line) && e.quantity === line.quantity);
    if (repeat) {
      return { duplicate_of: repeat.duplicate_of ?? repeat.id, reason: "same_item_and_quantity_within_5_minutes" };
    }
    return null;
  });
}

function sameItem(existing: ExistingLog, line: LineForDuplicateCheck): boolean {
  if (existing.item_id && line.item_id) return existing.item_id === line.item_id;
  return normalizeName(existing.item_name) === normalizeName(line.item_name);
}
