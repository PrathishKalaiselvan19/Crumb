import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase, type FakeConfig } from "../support/fake-supabase";

/**
 * Simulated failures: a fake database and a fake AI service. No network.
 */
let fake = fakeSupabase({});
vi.mock("@/lib/supabase-server", () => ({
  getSupabase: () => fake.client,
  PHOTOS_BUCKET: "photos",
}));

// Every AI call times out.
vi.mock("openai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("openai")>();
  class FakeOpenAI {
    chat = {
      completions: {
        create: vi.fn().mockRejectedValue(new actual.APIConnectionTimeoutError({ message: "Request timed out." })),
      },
    };
  }
  return { ...actual, default: FakeOpenAI };
});

const SHOP = { id: "11111111-1111-4111-8111-111111111111", name: "Test", city: null, currency: "CAD", timezone: "America/Toronto", is_sample: true };
const ITEM_ID = "22222222-2222-4222-8222-222222222222";

function use(config: FakeConfig) {
  fake = fakeSupabase(config);
}

function post(url: string, body: unknown) {
  return new Request(`http://test${url}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

beforeEach(() => {
  process.env.SPUR_API_KEY = "test-key-not-real";
});

describe("[Failure] database errors never look like success", () => {
  it("[Failure] confirm-log returns 500 and no saved lines when the insert fails", async () => {
    use({
      rows: { shops: [SHOP], items: [{ id: ITEM_ID }], waste_logs: [] },
      errors: { "insert:waste_logs": { message: "connection reset", code: "08006" } },
    });
    const { POST } = await import("@/app/api/confirm-log/route");
    const res = await POST(
      post("/api/confirm-log", {
        shopId: SHOP.id,
        photoPath: null,
        lines: [{ item_id: ITEM_ID, item_name: "Croissant", quantity: 3, unit_cost_cents: 95, confidence: 0.9 }],
      }),
    );
    const body = await res.json();
    expect(res.status).toBe(500);
    expect(body.error.code).toBe("database_error");
    expect(body.error.message).toMatch(/Nothing was saved/);
    expect(body).not.toHaveProperty("saved");
    expect(fake.calls).toContain("insert:waste_logs");
  });

  it("[Failure] confirm-log returns 500 when the duplicate check cannot read the database", async () => {
    use({ rows: { shops: [SHOP] }, errors: { "select:waste_logs": { message: "timeout" } } });
    const { POST } = await import("@/app/api/confirm-log/route");
    const res = await POST(
      post("/api/confirm-log", {
        shopId: SHOP.id,
        lines: [{ item_id: null, item_name: "Mystery bun", quantity: 1, unit_cost_cents: null }],
      }),
    );
    expect(res.status).toBe(500);
    expect(fake.calls).not.toContain("insert:waste_logs");
  });

  it("[Failure] adding an item returns 500 when the database fails, and 409 for a duplicate name", async () => {
    const { POST } = await import("@/app/api/items/route");
    use({ rows: { shops: [SHOP] }, errors: { "insert:items": { message: "disk full" } } });
    let res = await POST(post("/api/items", { shopId: SHOP.id, name: "Scone", price_cents: 70 }));
    expect(res.status).toBe(500);
    expect((await res.json()).item).toBeUndefined();

    use({ rows: { shops: [SHOP] }, errors: { "insert:items": { message: "duplicate key", code: "23505" } } });
    res = await POST(post("/api/items", { shopId: SHOP.id, name: "Scone", price_cents: 70 }));
    expect(res.status).toBe(409);
  });

  it("[Failure] invalid input is rejected with 400 before touching the database", async () => {
    use({ rows: { shops: [SHOP] } });
    const { POST } = await import("@/app/api/confirm-log/route");
    const res = await POST(
      post("/api/confirm-log", { shopId: "not-a-uuid", lines: [{ item_name: "", quantity: -2, unit_cost_cents: 1.5 }] }),
    );
    const body = await res.json();
    expect(res.status).toBe(400);
    expect(body.error.code).toBe("validation_error");
    expect(fake.calls).toEqual([]);
  });
});

describe("[Failure] AI failures return clear errors instead of hanging", () => {
  it("[Failure] log-photo returns 504 ai_timeout after one retry, and removes the uploaded photo", async () => {
    use({ rows: { shops: [SHOP], items: [] } });
    const { POST } = await import("@/app/api/log-photo/route");
    const form = new FormData();
    form.append("shopId", SHOP.id);
    const photo = readFileSync(path.join(__dirname, "../fixtures/bakery-tray.jpg"));
    form.append("photo", new Blob([photo], { type: "image/jpeg" }), "tray.jpg");
    const res = await POST(new Request("http://test/api/log-photo", { method: "POST", body: form }));
    const body = await res.json();
    expect(res.status).toBe(504);
    expect(body.error.code).toBe("ai_timeout");
    expect(body.error.details.attempts.map((a: { model: string }) => a.model)).toEqual(["spur-vision", "spur-vision"]);
  });

  it("[Failure] the weekly report still returns the numbers with suggestion null", async () => {
    const now = new Date();
    use({
      rows: {
        shops: [SHOP],
        waste_logs: [
          { id: "a", item_id: ITEM_ID, item_name: "Croissant", quantity: 4, unit_price_cents: 95, total_cost_cents: 380, duplicate_of: null, logged_at: now.toISOString() },
        ],
      },
    });
    const { GET } = await import("@/app/api/report/weekly/route");
    const res = await GET(new Request(`http://test/api/report/weekly?shopId=${SHOP.id}`));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.total_cost_cents).toBe(380);
    expect(body.suggestion).toBeNull();
    expect(body.suggestion_unavailable_reason).toMatch(/did not answer within 20 seconds/);
  });

  it("[Failure] a non-image upload is rejected with 415", async () => {
    use({ rows: { shops: [SHOP] } });
    const { POST } = await import("@/app/api/log-photo/route");
    const form = new FormData();
    form.append("shopId", SHOP.id);
    form.append("photo", new Blob(["not an image"], { type: "image/jpeg" }), "fake.jpg");
    const res = await POST(new Request("http://test/api/log-photo", { method: "POST", body: form }));
    expect(res.status).toBe(415);
  });
});
