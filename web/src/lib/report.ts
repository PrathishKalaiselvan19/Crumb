import { sumKnownOrZero } from "./sum";
import { normalizeName } from "./matching";
import { localDateKey, type LocalDay } from "./time";

export type ReportLog = {
  id: string;
  item_id: string | null;
  item_name: string;
  quantity: number | null;
  unit_price_cents: number | null;
  total_cost_cents: number | null;
  duplicate_of: string | null;
  logged_at: string;
};

export type DailyTotal = {
  date: string;
  weekday: string;
  /** Known cost. 0 when nothing was logged; null when logs exist but none has a known cost. */
  total_cost_cents: number | null;
  log_count: number;
  unknown_count: number;
};

export type ItemTotal = {
  item_id: string | null;
  item_name: string;
  /** Sum of known quantities. */
  quantity: number;
  /** Logs of this item whose quantity is unknown (not included in `quantity`). */
  unknown_quantity_count: number;
  total_cost_cents: number | null;
  /** Share of the week's known waste cost, whole percent. */
  share_of_total_percent: number | null;
  /** The weekday this item was wasted most, with how many. */
  worst_day: { date: string; weekday: string; quantity: number } | null;
  /** Average known quantity per day over the period (rounded). */
  average_per_day: number;
};

export type WeeklyNumbers = {
  period: { from: string; to: string; days: number; timezone: string };
  total_cost_cents: number;
  /** False when some logs have an unknown quantity or price, so the total is a minimum. */
  total_is_complete: boolean;
  log_count: number;
  unknown: { count: number; unknown_quantity: number; unknown_price: number };
  duplicates_excluded: number;
  daily: DailyTotal[];
  worst_day: { date: string; weekday: string; total_cost_cents: number } | null;
  top_items: ItemTotal[];
};

/**
 * Builds the weekly numbers from confirmed logs. Duplicates are excluded.
 * Unknown quantities or prices are counted, never treated as 0.
 */
export function buildWeeklyNumbers(logs: ReportLog[], days: LocalDay[], timeZone: string): WeeklyNumbers {
  const counted = logs.filter((l) => l.duplicate_of === null);
  const dayKeyOf = new Map(counted.map((l) => [l.id, localDateKey(l.logged_at, timeZone)]));

  const daily: DailyTotal[] = days.map((d) => {
    const dayLogs = counted.filter((l) => dayKeyOf.get(l.id) === d.date);
    return {
      date: d.date,
      weekday: d.weekday,
      total_cost_cents: sumKnownOrZero(dayLogs.map((l) => l.total_cost_cents)),
      log_count: dayLogs.length,
      unknown_count: dayLogs.filter((l) => l.total_cost_cents === null).length,
    };
  });

  const weekTotal = sumKnownOrZero(counted.map((l) => l.total_cost_cents)) ?? 0;

  let worst: WeeklyNumbers["worst_day"] = null;
  for (const d of daily) {
    if (d.total_cost_cents !== null && d.total_cost_cents > 0 && (!worst || d.total_cost_cents > worst.total_cost_cents)) {
      worst = { date: d.date, weekday: d.weekday, total_cost_cents: d.total_cost_cents };
    }
  }

  // Group by price-list item, or by normalised name for unmatched items.
  const groups = new Map<string, ReportLog[]>();
  for (const l of counted) {
    const key = l.item_id ?? `name:${normalizeName(l.item_name)}`;
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }

  const items: ItemTotal[] = [...groups.values()].map((group) => {
    const cost = sumKnownOrZero(group.map((l) => l.total_cost_cents));
    const perDay = days.map((d) => ({
      date: d.date,
      weekday: d.weekday,
      quantity: group
        .filter((l) => dayKeyOf.get(l.id) === d.date && l.quantity !== null)
        .reduce((a, l) => a + (l.quantity ?? 0), 0),
    }));
    const worstDay = perDay.reduce<(typeof perDay)[number] | null>(
      (best, d) => (d.quantity > 0 && (!best || d.quantity > best.quantity) ? d : best),
      null,
    );
    const quantity = group.reduce((a, l) => a + (l.quantity ?? 0), 0);
    return {
      item_id: group[0].item_id,
      item_name: group[group.length - 1].item_name,
      quantity,
      unknown_quantity_count: group.filter((l) => l.quantity === null).length,
      total_cost_cents: cost,
      share_of_total_percent: cost !== null && weekTotal > 0 ? Math.round((cost / weekTotal) * 100) : null,
      worst_day: worstDay,
      average_per_day: Math.round(quantity / Math.max(days.length, 1)),
    };
  });

  const top_items = items
    .filter((i) => i.total_cost_cents !== null && i.total_cost_cents > 0)
    .sort((a, b) => (b.total_cost_cents ?? 0) - (a.total_cost_cents ?? 0))
    .slice(0, 3);

  const unknownQuantity = counted.filter((l) => l.quantity === null).length;
  const unknownPrice = counted.filter((l) => l.unit_price_cents === null).length;
  const unknownCount = counted.filter((l) => l.total_cost_cents === null).length;

  return {
    period: { from: days[0].date, to: days[days.length - 1].date, days: days.length, timezone: timeZone },
    total_cost_cents: weekTotal,
    total_is_complete: unknownCount === 0,
    log_count: counted.length,
    unknown: { count: unknownCount, unknown_quantity: unknownQuantity, unknown_price: unknownPrice },
    duplicates_excluded: logs.length - counted.length,
    daily,
    worst_day: worst,
    top_items,
  };
}
