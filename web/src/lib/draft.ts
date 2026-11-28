import type { VisionLine } from "./ai/vision";
import { matchItem, type MatchKind, type PriceListItem } from "./matching";

export type DraftLine = {
  item_id: string | null;
  item_name: string;
  quantity: number | null;
  unit_cost_cents: number | null;
  total_cost_cents: number | null;
  confidence: number | null;
  /** How the item was matched to the price list. null = not on the price list. */
  match: MatchKind | null;
};

/**
 * Turns the AI's lines into draft lines with prices from the price list.
 * Lines that match the same item are merged. Unknown stays null: an unmatched
 * item has no price, and a missing count or price gives no total.
 */
export function buildDraftLines(lines: VisionLine[], priceList: PriceListItem[]): DraftLine[] {
  const out: DraftLine[] = [];
  const byItemId = new Map<string, DraftLine>();

  for (const line of lines) {
    const match = matchItem(line.item_name, priceList);

    if (match) {
      const existing = byItemId.get(match.item.id);
      if (existing) {
        existing.quantity =
          existing.quantity === null || line.quantity === null ? null : existing.quantity + line.quantity;
        existing.confidence = minNullable(existing.confidence, line.confidence);
        existing.total_cost_cents = multiply(existing.quantity, existing.unit_cost_cents);
        continue;
      }
      const draft: DraftLine = {
        item_id: match.item.id,
        item_name: match.item.name,
        quantity: line.quantity,
        unit_cost_cents: match.item.price_cents,
        total_cost_cents: multiply(line.quantity, match.item.price_cents),
        confidence: line.confidence,
        match: match.kind,
      };
      byItemId.set(match.item.id, draft);
      out.push(draft);
    } else {
      out.push({
        item_id: null,
        item_name: line.item_name,
        quantity: line.quantity,
        unit_cost_cents: null,
        total_cost_cents: null,
        confidence: line.confidence,
        match: null,
      });
    }
  }
  return out;
}

export function multiply(quantity: number | null, unitCents: number | null): number | null {
  return quantity === null || unitCents === null ? null : quantity * unitCents;
}

function minNullable(a: number | null, b: number | null): number | null {
  if (a === null || b === null) return null;
  return Math.min(a, b);
}
