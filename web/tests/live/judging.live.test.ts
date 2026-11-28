import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Live tests: the real Supabase project and the real Spur AI, using the keys in
 * web/.env.local. They use the sample shop (seeding it if it is missing) and
 * delete every log, item and photo they create.
 * Skipped automatically when the keys are not set.
 */
const hasKeys = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.SPUR_API_KEY);

describe.skipIf(!hasKeys)("live API (real database + real AI)", () => {
  let shopId = "";
  const createdLogIds: string[] = [];
  const createdPhotos: string[] = [];
  const createdItemIds: string[] = [];

  const supabase = async () => (await import("@/lib/supabase-server")).getSupabase();

  beforeAll(async () => {
    const db = await supabase();
    const { SAMPLE_SHOP, seedDemoData } = await import("@/lib/seed");
    const { data } = await db.from("shops").select("id").eq("name", SAMPLE_SHOP.name).eq("is_sample", true).limit(1);
    shopId = data?.[0]?.id ?? (await seedDemoData(db)).shop_id;
  });

  afterAll(async () => {
    const db = await supabase();
    if (createdLogIds.length) await db.from("waste_logs").delete().in("id", createdLogIds);
    if (createdPhotos.length) await db.storage.from("photos").remove(createdPhotos);
    if (createdItemIds.length) await db.from("items").delete().in("id", createdItemIds);
  });

  const json = (url: string, body: unknown) =>
    new Request(`http://test${url}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  async function logPhoto() {
    const { POST } = await import("@/app/api/log-photo/route");
    const form = new FormData();
    form.append("shopId", shopId);
    const photo = readFileSync(path.join(__dirname, "../fixtures/bakery-tray.jpg"));
    form.append("photo", new Blob([photo], { type: "image/jpeg" }), "bakery-tray.jpg");
    const started = Date.now();
    const res = await POST(new Request("http://test/api/log-photo", { method: "POST", body: form }));
    const body = await res.json();
    if (body.photoPath) createdPhotos.push(body.photoPath);
    return { res, body, ms: Date.now() - started };
  }

  async function confirm(body: unknown) {
    const { POST } = await import("@/app/api/confirm-log/route");
    const res = await POST(json("/api/confirm-log", body));
    const out = await res.json();
    for (const log of out.logs ?? []) createdLogIds.push(log.id);
    return { res, body: out };
  }

  type Line = { item_id: string | null; item_name: string; quantity: number | null; unit_cost_cents: number | null; total_cost_cents: number | null; confidence: number | null };

  it("[Normal] a bakery photo produces sensible draft lines priced from the price list", async () => {
    const { res, body, ms } = await logPhoto();
    console.log(`  log-photo took ${ms} ms (AI ${body.ai?.ms} ms, model ${body.ai?.model}):`);
    for (const l of body.lines ?? []) {
      console.log(`    ${l.item_name}: qty ${l.quantity}, unit ${l.unit_cost_cents}, total ${l.total_cost_cents}, conf ${l.confidence}, match ${l.match}`);
    }
    expect(res.status).toBe(200);
    expect(body.photoPath).toMatch(new RegExp(`^${shopId}/[0-9a-f-]{36}\\.jpg$`));
    expect(body.lines.length).toBeGreaterThan(0);

    const lines = body.lines as Line[];
    // The tray has croissants on it, and Croissant is on the price list.
    const croissant = lines.find((l) => l.item_name === "Croissant");
    expect(croissant?.item_id).toBeTruthy();
    expect(croissant?.unit_cost_cents).toBe(95);
    for (const l of lines) {
      if (l.quantity !== null) expect(l.quantity).toBeGreaterThanOrEqual(1);
      if (l.quantity !== null) expect(l.quantity).toBeLessThanOrEqual(20);
      expect(l.total_cost_cents).toBe(l.quantity !== null && l.unit_cost_cents !== null ? l.quantity * l.unit_cost_cents : null);
      if (l.item_id === null) expect(l.unit_cost_cents).toBeNull();
    }
    expect(ms).toBeLessThan(45_000);
  });

  it("[Missing data] an unmatched item with an unknown count is saved as null, and totals say they are incomplete", async () => {
    const { res, body } = await confirm({
      shopId,
      photoPath: null,
      lines: [{ item_id: null, item_name: `test mystery pastry ${Date.now()}`, quantity: null, unit_cost_cents: null, confidence: 0.3 }],
    });
    expect(res.status).toBe(201);
    expect(body.logs[0]).toMatchObject({ quantity: null, unit_cost_cents: null, total_cost_cents: null });
    expect(body.total_cost_cents).toBeNull();
    expect(body.total_is_complete).toBe(false);

    const { GET } = await import("@/app/api/logs/today/route");
    const today = await (await GET(new Request(`http://test/api/logs/today?shopId=${shopId}`))).json();
    const mine = today.logs.find((l: { id: string }) => l.id === body.logs[0].id);
    expect(mine.total_cost_cents).toBeNull();
    expect(today.totals.total_is_complete).toBe(false);
    expect(today.totals.unknown_count).toBeGreaterThanOrEqual(1);
  });

  it("[Duplicate] confirming the same photo's lines twice sets duplicate_of", async () => {
    const { body: draft } = await logPhoto();
    const lines = (draft.lines as Line[]).map((l) => ({ ...l, quantity: l.quantity ?? 1 }));

    const first = await confirm({ shopId, photoPath: draft.photoPath, lines });
    expect(first.res.status).toBe(201);
    expect(first.body.possibleDuplicate).toBe(false);

    const second = await confirm({ shopId, photoPath: draft.photoPath, lines });
    expect(second.res.status).toBe(201);
    expect(second.body.possibleDuplicate).toBe(true);
    const firstIds = new Set(first.body.logs.map((l: { id: string }) => l.id));
    for (const log of second.body.logs) {
      expect(firstIds.has(log.duplicate_of)).toBe(true);
      expect(log.duplicate_reason).toBe("same_photo");
    }
  });

  it("[Duplicate] the same item and quantity within 5 minutes is flagged, even without a photo", async () => {
    const name = `test scone ${Date.now()}`;
    const line = { item_id: null, item_name: name, quantity: 7, unit_cost_cents: 70, confidence: null };
    const first = await confirm({ shopId, lines: [line] });
    const second = await confirm({ shopId, lines: [line] });
    expect(first.body.possibleDuplicate).toBe(false);
    expect(second.body.possibleDuplicate).toBe(true);
    expect(second.body.logs[0].duplicate_of).toBe(first.body.logs[0].id);
    expect(second.body.logs[0].duplicate_reason).toBe("same_item_and_quantity_within_5_minutes");
    // Duplicates are left out of the total.
    expect(second.body.total_cost_cents).toBe(0);
  });

  it("[Outdated] an item whose price is older than 90 days is flagged stale", async () => {
    const { GET } = await import("@/app/api/items/route");
    const res = await GET(new Request(`http://test/api/items?shopId=${shopId}`));
    const body = await res.json();
    expect(res.status).toBe(200);
    const sourdough = body.items.find((i: { name: string }) => i.name === "Sourdough Loaf");
    const croissant = body.items.find((i: { name: string }) => i.name === "Croissant");
    expect(sourdough).toMatchObject({ stale: true });
    expect(sourdough.price_age_days).toBeGreaterThan(90);
    expect(croissant).toMatchObject({ stale: false });
  });

  it("[Outdated] updating a price clears the stale flag", async () => {
    const { POST } = await import("@/app/api/items/route");
    const { PATCH } = await import("@/app/api/items/[id]/route");
    const created = await (await POST(json("/api/items", { shopId, name: `Test Item ${Date.now()}`, price_cents: null }))).json();
    createdItemIds.push(created.item.id);
    expect(created.item).toMatchObject({ price_cents: null, stale: false, price_age_days: null });

    const req = new Request("http://test/api/items/x", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ price_cents: 250 }) });
    const res = await PATCH(req, { params: Promise.resolve({ id: created.item.id }) } as never);
    const updated = await res.json();
    expect(res.status).toBe(200);
    expect(updated.item).toMatchObject({ price_cents: 250, stale: false, price_age_days: 0 });
    expect(updated.item.price_updated_at).toBeTruthy();
  });

  it("[Normal] the weekly report returns numbers, excludes duplicates and includes an AI suggestion", async () => {
    const { GET } = await import("@/app/api/report/weekly/route");
    const started = Date.now();
    const res = await GET(new Request(`http://test/api/report/weekly?shopId=${shopId}`));
    const body = await res.json();
    console.log(`  weekly report took ${Date.now() - started} ms; suggestion (${body.suggestion_model}): ${body.suggestion ?? body.suggestion_unavailable_reason}`);
    expect(res.status).toBe(200);
    expect(body.daily).toHaveLength(7);
    expect(body.top_items.length).toBeGreaterThan(0);
    expect(body.top_items.length).toBeLessThanOrEqual(3);
    expect(body.total_cost_cents).toBeGreaterThan(0);
    expect(body.worst_day).not.toBeNull();
    // Either a suggestion, or a clear reason why not. Never both missing.
    expect(body.suggestion !== null || typeof body.suggestion_unavailable_reason === "string").toBe(true);
  });
});
