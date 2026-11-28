import { describe, expect, it } from "vitest";
import { allowedNumbers, buildSuggestionFacts, checkSuggestion, cleanSuggestion } from "@/lib/ai/suggest";
import type { ItemRow } from "@/lib/db";
import { toItemResponse } from "@/lib/items";
import { buildWeeklyNumbers, type ReportLog } from "@/lib/report";
import { lastLocalDays, localDateKey, localDay } from "@/lib/time";

const TZ = "America/Toronto";

describe("America/Toronto day boundaries", () => {
  it("11 pm in Toronto is still the same local day (already the next day in UTC)", () => {
    const at = new Date("2026-11-24T04:00:00Z"); // 23:00 EST on Nov 23
    const day = localDay(at, TZ);
    expect(day.date).toBe("2026-11-23");
    expect(day.weekday).toBe("Monday");
    expect(day.start.toISOString()).toBe("2026-11-23T05:00:00.000Z");
    expect(day.end.toISOString()).toBe("2026-11-24T05:00:00.000Z");
  });

  it("handles the end of daylight saving time (a 25-hour day)", () => {
    const day = localDay(new Date("2026-11-01T15:00:00Z"), TZ);
    expect(day.start.toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(day.end.toISOString()).toBe("2026-11-02T05:00:00.000Z");
  });

  it("lists the last 7 local days, oldest first, ending today", () => {
    const days = lastLocalDays(7, new Date("2026-11-28T20:00:00Z"), TZ);
    expect(days.map((d) => d.date)).toEqual([
      "2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28",
    ]);
  });

  it("maps a UTC timestamp to its Toronto date", () => {
    expect(localDateKey("2026-11-28T03:30:00Z", TZ)).toBe("2026-11-27");
  });
});

describe("[Outdated] stale prices", () => {
  const base: ItemRow = {
    id: "i", shop_id: "s", name: "Sourdough Loaf", category: null, price_cents: 320,
    price_updated_at: null, currency: "CAD", is_active: true, is_sample: true, created_at: "", updated_at: "",
  };
  const now = new Date("2026-11-28T12:00:00Z");

  it("[Outdated] a price set 124 days ago is flagged stale", () => {
    const item = toItemResponse({ ...base, price_updated_at: "2026-07-27T12:00:00Z" }, now);
    expect(item).toMatchObject({ stale: true, price_age_days: 124 });
  });

  it("[Outdated] a price set 90 days ago is not stale yet; 91 days is", () => {
    expect(toItemResponse({ ...base, price_updated_at: "2026-08-30T12:00:00Z" }, now).stale).toBe(false);
    expect(toItemResponse({ ...base, price_updated_at: "2026-08-29T12:00:00Z" }, now).stale).toBe(true);
  });

  it("[Outdated] an item with no price is not called stale, and its age is unknown (null)", () => {
    expect(toItemResponse({ ...base, price_cents: null }, now)).toMatchObject({ stale: false, price_age_days: null });
  });
});

describe("weekly numbers", () => {
  const days = lastLocalDays(7, new Date("2026-11-28T20:00:00Z"), TZ);
  const log = (id: string, day: string, over: Partial<ReportLog>): ReportLog => ({
    id, item_id: "croissant", item_name: "Croissant", quantity: 2, unit_price_cents: 95, total_cost_cents: 190,
    duplicate_of: null, logged_at: `${day}T23:00:00Z`, ...over,
  });
  const logs: ReportLog[] = [
    log("a", "2026-11-23", { quantity: 10, total_cost_cents: 950 }), // Monday
    log("b", "2026-11-23", { item_id: "sandwich", item_name: "Turkey Sandwich", quantity: 3, unit_price_cents: 425, total_cost_cents: 1275 }),
    log("c", "2026-11-24", {}),
    log("dup", "2026-11-24", { duplicate_of: "c" }),
    log("soup", "2026-11-25", { item_id: "soup", item_name: "Soup of the Day", quantity: null, unit_price_cents: 180, total_cost_cents: null }),
  ];
  const n = buildWeeklyNumbers(logs, days, TZ);

  it("[Duplicate] leaves duplicates out of every total", () => {
    expect(n.duplicates_excluded).toBe(1);
    expect(n.total_cost_cents).toBe(950 + 1275 + 190);
    expect(n.daily.find((d) => d.date === "2026-11-24")?.total_cost_cents).toBe(190);
  });

  it("[Missing data] counts unknown values instead of treating them as 0", () => {
    expect(n.unknown).toEqual({ count: 1, unknown_quantity: 1, unknown_price: 0 });
    expect(n.total_is_complete).toBe(false);
    // A day whose only log has an unknown cost has an unknown total, not $0.
    expect(n.daily.find((d) => d.date === "2026-11-25")?.total_cost_cents).toBeNull();
    // A day with no logs really is $0.
    expect(n.daily.find((d) => d.date === "2026-11-26")?.total_cost_cents).toBe(0);
  });

  it("[Normal] finds the worst day and the top items by cost", () => {
    expect(n.worst_day).toEqual({ date: "2026-11-23", weekday: "Monday", total_cost_cents: 2225 });
    expect(n.top_items.map((i) => i.item_name)).toEqual(["Turkey Sandwich", "Croissant"]);
    expect(n.top_items[1]).toMatchObject({ quantity: 12, total_cost_cents: 1140, worst_day: { weekday: "Monday", quantity: 10 } });
  });

  it("returns real zeros for an empty week", () => {
    const empty = buildWeeklyNumbers([], days, TZ);
    expect(empty).toMatchObject({ total_cost_cents: 0, total_is_complete: true, worst_day: null, top_items: [] });
  });

  it("rejects suggestions that invent numbers", () => {
    const allowed = allowedNumbers(buildSuggestionFacts(n));
    // 8 = 10 on Monday minus the average of 2 per day; $11.40 = the week's croissant waste.
    expect(checkSuggestion("Bake about 8 fewer croissants on Mondays; they cost $11.40 this week.", allowed).ok).toBe(true);
    expect(checkSuggestion("Bake 25% fewer croissants on Mondays.", allowed).ok).toBe(false);
    expect(checkSuggestion("Croissants cost $9.50 on Monday.", allowed).ok).toBe(false);
  });

  it("cleans up the model's formatting", () => {
    expect(cleanSuggestion('**Suggestion:** "Bake fewer croissants on Mondays." 🥐')).toBe("Bake fewer croissants on Mondays.");
  });
});
