import { z } from "zod";
import type { ItemRow } from "./db";
import { daysBetween } from "./time";

/** A price older than this is flagged as stale. */
export const STALE_PRICE_DAYS = 90;

/** Item price in CAD cents. null = price not set. */
export const priceCents = z
  .number()
  .int({ message: "Must be a whole number of cents." })
  .min(0)
  .max(1_000_000, { message: "Must be at most 1000000 cents ($10,000)." })
  .nullable();

export type ItemResponse = {
  id: string;
  shop_id: string;
  name: string;
  category: string | null;
  price_cents: number | null;
  currency: "CAD";
  price_updated_at: string | null;
  /** Whole days since the price was set. null if no price. */
  price_age_days: number | null;
  /** True if the price is older than 90 days (or its age is unknown). False if there is no price. */
  stale: boolean;
  is_active: boolean;
  is_sample: boolean;
};

export function toItemResponse(row: ItemRow, now: Date = new Date()): ItemResponse {
  const hasPrice = row.price_cents !== null;
  const age = hasPrice && row.price_updated_at ? daysBetween(new Date(row.price_updated_at), now) : null;
  return {
    id: row.id,
    shop_id: row.shop_id,
    name: row.name,
    category: row.category,
    price_cents: row.price_cents,
    currency: row.currency,
    price_updated_at: hasPrice ? row.price_updated_at : null,
    price_age_days: age,
    stale: hasPrice && (age === null || age > STALE_PRICE_DAYS),
    is_active: row.is_active,
    is_sample: row.is_sample,
  };
}
