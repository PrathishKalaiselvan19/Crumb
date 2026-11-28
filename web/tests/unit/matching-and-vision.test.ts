import { describe, expect, it } from "vitest";
import { MIN_CONFIDENCE, parseVisionResponse } from "@/lib/ai/vision";
import { buildDraftLines } from "@/lib/draft";
import { matchItem, normalizeName, type PriceListItem } from "@/lib/matching";

const priceList: PriceListItem[] = [
  { id: "croissant", name: "Croissant", price_cents: 95 },
  { id: "muffin", name: "Blueberry Muffin", price_cents: 85 },
  { id: "bagel", name: "Plain Bagel", price_cents: 45 },
  { id: "sourdough", name: "Sourdough Loaf", price_cents: 320 },
  { id: "cookie", name: "Chocolate Chip Cookie", price_cents: 40 },
  { id: "bun", name: "Cinnamon Bun", price_cents: 115 },
  { id: "sandwich", name: "Turkey Sandwich", price_cents: 425 },
  { id: "salad", name: "Garden Salad", price_cents: null }, // price not set
  { id: "soup", name: "Soup of the Day", price_cents: 180 },
];

describe("matching AI names to the price list", () => {
  it.each([
    ["croissant", "croissant", "exact"],
    ["Croissants", "croissant", "exact"],
    ["CROISSANT!", "croissant", "exact"],
    ["turkey sandwiches", "sandwich", "exact"],
    ["sourdough loaves", "sourdough", "exact"],
    ["chocolate chip cookies", "cookie", "exact"],
    ["cinnamon roll", "bun", "synonym"],
    ["cinnamon rolls", "bun", "synonym"],
    ["bagel", "bagel", "synonym"],
    ["soup", "soup", "synonym"],
    ["muffin", "muffin", "partial"],
    ["butter croissant", "croissant", "partial"],
  ])("%s -> %s (%s)", (aiName, itemId, kind) => {
    const match = matchItem(aiName, priceList);
    expect(match?.item.id).toBe(itemId);
    expect(match?.kind).toBe(kind);
  });

  it("leaves unknown items unmatched instead of guessing", () => {
    expect(matchItem("pastry", priceList)).toBeNull();
    expect(matchItem("bar", priceList)).toBeNull();
    expect(matchItem("chocolate muffin", priceList)).toBeNull();
    expect(matchItem("", priceList)).toBeNull();
  });

  it("ignores inactive items", () => {
    expect(matchItem("scone", [{ id: "s", name: "Scone", price_cents: 70, is_active: false }])).toBeNull();
  });

  it("normalises accents and punctuation", () => {
    expect(normalizeName("  Pain-au-Chocolat (warm) ")).toBe("pain au chocolat warm");
    expect(normalizeName("Crème brûlée")).toBe("creme brulee");
  });
});

describe("[Normal] draft lines from a vision result", () => {
  it("[Normal] matches items, adds the unit cost and totals", () => {
    const lines = buildDraftLines(
      [
        { item_name: "croissant", quantity: 3, confidence: 0.9 },
        { item_name: "blueberry muffins", quantity: 6, confidence: 0.8 },
      ],
      priceList,
    );
    expect(lines).toEqual([
      { item_id: "croissant", item_name: "Croissant", quantity: 3, unit_cost_cents: 95, total_cost_cents: 285, confidence: 0.9, match: "exact" },
      { item_id: "muffin", item_name: "Blueberry Muffin", quantity: 6, unit_cost_cents: 85, total_cost_cents: 510, confidence: 0.8, match: "exact" },
    ]);
  });

  it("[Normal] merges two lines for the same item", () => {
    const lines = buildDraftLines(
      [
        { item_name: "croissant", quantity: 2, confidence: 0.9 },
        { item_name: "butter croissant", quantity: 1, confidence: 0.7 },
      ],
      priceList,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ item_id: "croissant", quantity: 3, total_cost_cents: 285, confidence: 0.7 });
  });
});

describe("[Missing data] unknown stays null, never 0", () => {
  it("[Missing data] an unmatched item has null price and null total", () => {
    const [line] = buildDraftLines([{ item_name: "pastry", quantity: 5, confidence: 0.7 }], priceList);
    expect(line).toMatchObject({ item_id: null, quantity: 5, unit_cost_cents: null, total_cost_cents: null });
  });

  it("[Missing data] an item with no price set has null price and null total", () => {
    const [line] = buildDraftLines([{ item_name: "garden salad", quantity: 2, confidence: 0.9 }], priceList);
    expect(line).toMatchObject({ item_id: "salad", unit_cost_cents: null, total_cost_cents: null });
  });

  it(`[Missing data] confidence below ${MIN_CONFIDENCE} turns the count into null`, () => {
    const lines = parseVisionResponse('{"items":[{"item_name":"croissant","quantity":4,"confidence":0.4}]}');
    expect(lines).toEqual([{ item_name: "croissant", quantity: null, confidence: 0.4 }]);
    const [draft] = buildDraftLines(lines, priceList);
    expect(draft.quantity).toBeNull();
    expect(draft.total_cost_cents).toBeNull();
  });

  it("[Missing data] unclear counts become null, not 0", () => {
    const lines = parseVisionResponse(
      JSON.stringify({
        items: [
          { item_name: "soup", quantity: "a few", confidence: 0.9 },
          { item_name: "scone", quantity: 0, confidence: 0.9 },
          { item_name: "bagel", quantity: 2.5, confidence: 0.9 },
          { item_name: "cookie", quantity: null, confidence: 0.9 },
          { item_name: "muffin", quantity: 3 }, // no confidence given
        ],
      }),
    );
    expect(lines.map((l) => l.quantity)).toEqual([null, null, null, null, null]);
    expect(lines.every((l) => l.quantity !== 0)).toBe(true);
  });

  it("[Missing data] a null count gives a null total even when merged", () => {
    const lines = buildDraftLines(
      [
        { item_name: "croissant", quantity: 2, confidence: 0.9 },
        { item_name: "croissants", quantity: null, confidence: 0.5 },
      ],
      priceList,
    );
    expect(lines[0]).toMatchObject({ quantity: null, total_cost_cents: null });
  });
});

describe("parsing the vision model's reply", () => {
  it("accepts code fences, a bare array and percentage confidence", () => {
    expect(parseVisionResponse('```json\n[{"item_name":"Scone","quantity":"2","confidence":85}]\n```')).toEqual([
      { item_name: "scone", quantity: 2, confidence: 0.85 },
    ]);
  });

  it("finds the JSON inside extra prose", () => {
    expect(parseVisionResponse('Sure! {"items":[{"item_name":"bagel","quantity":1,"confidence":0.9}]} Hope that helps.')).toHaveLength(1);
  });

  it("returns an empty list when there is no food", () => {
    expect(parseVisionResponse('{"items":[]}')).toEqual([]);
  });

  it("throws when the reply is not usable at all", () => {
    expect(() => parseVisionResponse("I see some croissants.")).toThrow();
    expect(() => parseVisionResponse('{"food":"croissant"}')).toThrow();
  });
});
