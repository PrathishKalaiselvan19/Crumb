# Crumb API

The backend for the Crumb phone app and website. Every route lives under `/api` in this Next.js app.

- **Base URL:** `http://localhost:3000` locally. In production, the Vercel URL.
- **Format:** JSON in and out. The one exception is `POST /api/log-photo`, which takes `multipart/form-data`.
- **Money:** always integer **cents, CAD**. For example, `95` is $0.95. Format it for display with `Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" })`.
- **Time:** timestamps are ISO 8601 in UTC. "Today" and "the last 7 days" are calendar days in **America/Toronto**.
- **Unknown values are `null`, never `0`.** Show them as unknown, for example "—" or "Price not set". When a total leaves out unknown values, `total_is_complete` is `false`, and the UI should say the total is a minimum. A total of `0` means nothing was logged.
- **Sample data:** rows with `is_sample: true` are demo data. Show a "Sample" label wherever they appear.
- **Duplicates:** logs with `duplicate_of` set are listed, but left out of every total.
- **Auth:** none yet. See [Security notes](#security-notes).

## Contents

| Method | Path | Purpose |
|---|---|---|
| GET | [`/api/health`](#get-apihealth) | Check that the backend is reachable |
| GET | [`/api/demo/shop`](#get-apidemoshop) | The sample shop's id |
| POST | [`/api/demo/reset`](#post-apidemoreset) | Reset the demo data |
| GET | [`/api/items?shopId=`](#get-apiitemsshopid) | Price list, with stale flags |
| POST | [`/api/items`](#post-apiitems) | Add an item |
| PATCH | [`/api/items/:id`](#patch-apiitemsid) | Update an item or its price |
| POST | [`/api/log-photo`](#post-apilog-photo) | Photo to **draft** lines (nothing saved) |
| POST | [`/api/confirm-log`](#post-apiconfirm-log) | Save the lines staff confirmed |
| GET | [`/api/logs/today?shopId=`](#get-apilogstodayshopid) | Today's confirmed logs and total |
| GET | [`/api/report/weekly?shopId=`](#get-apireportweeklyshopid) | Last 7 days, plus one AI suggestion |

The main flow is:

1. Get the shop with `GET /api/demo/shop`.
2. Staff take a photo, and the app sends it to `POST /api/log-photo`, which returns a draft.
3. Staff review and edit the draft, then the app sends it to `POST /api/confirm-log`.
4. The app shows the day with `GET /api/logs/today`.
5. The owner sees the week with `GET /api/report/weekly`.

---

## Errors

Every error has the same shape and a matching HTTP status:

```json
{
  "error": {
    "code": "validation_error",
    "message": "The request body is not valid.",
    "details": [{ "path": "lines.0.quantity", "message": "Too small: expected number to be >0" }]
  }
}
```

`details` is only present for some errors. Show `message` to the user. It is written for people.

| Status | `code` | When |
|---|---|---|
| 400 | `validation_error` | A field is missing or invalid. `details` lists each problem. |
| 400 | `invalid_json` | The body is not valid JSON. |
| 400 | `invalid_form` | `log-photo` did not receive `multipart/form-data`. |
| 400 | `unknown_item` | `confirm-log` got an `item_id` that is not on this shop's price list. `details.item_ids` lists them. |
| 400 | `invalid_value` / `invalid_reference` | The database rejected a value. |
| 404 | `shop_not_found` | No shop has that `shopId`. |
| 404 | `item_not_found` | No item has that id. |
| 404 | `sample_shop_missing` | The demo shop has not been seeded yet. |
| 409 | `item_exists` | An item with that name (ignoring case) is already on the price list. |
| 413 | `photo_too_large` | The photo is over 10 MB. |
| 415 | `unsupported_photo_type` | The file is not a JPEG, PNG, WebP or HEIC, judged by the file's bytes rather than its name. |
| 422 | `photo_unreadable` | The image could not be decoded. |
| 500 | `database_error` | The database failed. **Nothing was saved.** It is safe to retry. |
| 500 | `storage_error` | The photo could not be stored. Nothing was saved. |
| 500 | `server_misconfigured` | A server environment variable is missing. |
| 500 | `internal_error` | Anything else. Nothing was saved. |
| 502 | `ai_unavailable` / `ai_bad_response` | The AI failed twice: the main model, then the fallback. |
| 504 | `ai_timeout` | The AI did not answer within 20 s, twice. |

A route only returns a success status (`200` or `201`) after the database has confirmed the write.

---

## GET /api/health

```bash
curl http://localhost:3000/api/health
```

```json
{ "ok": true, "service": "crumb" }
```

---

## GET /api/demo/shop

Returns the sample shop, "Maple Street Bakery". Use its `id` as `shopId` everywhere else.

```bash
curl http://localhost:3000/api/demo/shop
```

**200**
```json
{
  "id": "92cc4e83-9f33-45b6-87fb-e49f923e4f20",
  "name": "Maple Street Bakery",
  "city": "Kitchener-Waterloo",
  "timezone": "America/Toronto",
  "currency": "CAD",
  "is_sample": true
}
```

Errors: `404 sample_shop_missing`.

---

## POST /api/demo/reset

Puts the demo back to its starting state, so every judge sees the same data. It does four things:

- Deletes **all** waste logs and uploaded photos of the sample shop.
- Resets its price list (removing any items added during a demo).
- Re-inserts 3 weeks of sample logs, ending today.
- Never touches other shops.

```bash
curl -X POST http://localhost:3000/api/demo/reset
```

**200**
```json
{
  "reset": true,
  "shop_id": "92cc4e83-9f33-45b6-87fb-e49f923e4f20",
  "shop_name": "Maple Street Bakery",
  "items": 10,
  "logs": 201,
  "days": 21,
  "waste_percent_of_production": 6.3,
  "total_cost_cents_known": 59375,
  "special": {
    "unknown_quantity_log_id": "9b2e9a4c-...",
    "duplicate_log_id": "ee7be08e-...",
    "duplicate_of_log_id": "5b80e836-...",
    "stale_price_item": "Sourdough Loaf"
  },
  "photos_removed": 2
}
```

---

## GET /api/items?shopId=

The shop's price list, sorted by name. `price_cents` is the item's **unit cost to the café**.

```bash
curl "http://localhost:3000/api/items?shopId=92cc4e83-9f33-45b6-87fb-e49f923e4f20"
```

**200**
```json
{
  "shopId": "92cc4e83-9f33-45b6-87fb-e49f923e4f20",
  "currency": "CAD",
  "items": [
    {
      "id": "1f306ffb-36b7-4082-a209-3998689e3cd3",
      "shop_id": "92cc4e83-9f33-45b6-87fb-e49f923e4f20",
      "name": "Sourdough Loaf",
      "category": "Bread",
      "price_cents": 320,
      "currency": "CAD",
      "price_updated_at": "2026-07-27T23:03:07.662+00:00",
      "price_age_days": 124,
      "stale": true,
      "is_active": true,
      "is_sample": true
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `price_cents` | Unit cost in cents. `null` means no price is set: show "Price not set". |
| `price_updated_at` | When the price last changed. `null` if there is no price. |
| `price_age_days` | Whole days since then. `null` if there is no price. |
| `stale` | `true` if the price is more than 90 days old. Prompt the owner to check it. `false` if there is no price. |
| `is_active` | `false` items are hidden from new photo matches but kept for history. |

Errors: `400 validation_error`, `404 shop_not_found`.

---

## POST /api/items

Adds an item to the price list.

```bash
curl -X POST http://localhost:3000/api/items \
  -H "Content-Type: application/json" \
  -d '{"shopId":"92cc4e83-9f33-45b6-87fb-e49f923e4f20","name":"Banana Bread","category":"Bread","price_cents":150}'
```

| Field | Type | Required |
|---|---|---|
| `shopId` | UUID | yes |
| `name` | string, 1 to 80 characters | yes |
| `price_cents` | integer, 0 to 1,000,000, or `null` | yes (`null` = not set yet) |
| `category` | string, or `null` | no |

**201** `{ "item": { ...same shape as in GET /api/items... } }`

Errors: `400 validation_error`, `404 shop_not_found`, `409 item_exists`, `500 database_error`.

---

## PATCH /api/items/:id

Updates an item. Send only the fields to change, and at least one. Changing `price_cents` sets `price_updated_at` to now, which clears `stale`.

```bash
curl -X PATCH http://localhost:3000/api/items/1f306ffb-36b7-4082-a209-3998689e3cd3 \
  -H "Content-Type: application/json" \
  -d '{"price_cents":340}'
```

| Field | Type |
|---|---|
| `name` | string, 1 to 80 characters |
| `category` | string, or `null` |
| `price_cents` | integer, 0 to 1,000,000, or `null` |
| `is_active` | boolean |

**200** `{ "item": { ... } }`

Errors: `400 validation_error`, `404 item_not_found`, `409 item_exists`, `500 database_error`.

---

## POST /api/log-photo

Sends a photo of food about to be binned. The server:

1. Stores the photo in the private `photos` bucket.
2. Asks the vision AI what is in it.
3. Matches the names to the price list.
4. Returns a **draft**.

**Nothing is written to the waste log here.** Show the draft for staff to fix, then send it to `/api/confirm-log`.

`multipart/form-data` fields:

| Field | Type |
|---|---|
| `shopId` | UUID |
| `photo` | JPEG, PNG, WebP or HEIC, at most 10 MB |

```bash
curl -X POST http://localhost:3000/api/log-photo \
  -F "shopId=92cc4e83-9f33-45b6-87fb-e49f923e4f20" \
  -F "photo=@tests/fixtures/bakery-tray.jpg;type=image/jpeg"
```

**200**
```json
{
  "photoPath": "92cc4e83-9f33-45b6-87fb-e49f923e4f20/8e3b5b5d-8f8f-408a-9204-677b11716458.jpg",
  "lines": [
    {
      "item_id": "49226a23-bd00-493e-97b6-3ae02a057479",
      "item_name": "Croissant",
      "quantity": 2,
      "unit_cost_cents": 95,
      "total_cost_cents": 190,
      "confidence": 0.8,
      "match": "exact"
    },
    {
      "item_id": null,
      "item_name": "pastry",
      "quantity": 6,
      "unit_cost_cents": null,
      "total_cost_cents": null,
      "confidence": 0.9,
      "match": null
    }
  ],
  "ai": { "model": "spur-vision", "ms": 748, "attempts": 1 },
  "warnings": ["Some items are not on the price list, so their cost is unknown."]
}
```

| Line field | Meaning |
|---|---|
| `item_id` | The price-list item it matched, or `null` if the item is not on the price list. |
| `item_name` | The price-list name if matched, otherwise the AI's name (lowercase). |
| `quantity` | The AI's count, or `null` if it could not count or its confidence was below 0.6. **Ask staff to enter it.** |
| `unit_cost_cents` | From the price list, or `null` if the item is unmatched or has no price. |
| `total_cost_cents` | `quantity × unit_cost_cents`, or `null` if either is unknown. |
| `confidence` | 0 to 1, from the AI. `null` if the model gave none. |
| `match` | How the name was matched: `"exact"`, `"synonym"` (for example "cinnamon roll" for Cinnamon Bun), `"partial"` (for example "muffin" for the shop's only muffin), or `null`. |

`warnings` are short sentences you can show as they are. An empty `lines` list means no food was recognised, and staff should add items by hand.

**Timing:** usually 1.5 to 2.5 s for a JPEG. HEIC is converted on the server first, which adds about 8 s for a 3 MB photo. If the AI is down, the request fails after two attempts of up to 20 s each, at most about 45 s in total.

Errors: `400 validation_error`/`invalid_form`, `404 shop_not_found`, `413 photo_too_large`, `415 unsupported_photo_type`, `422 photo_unreadable`, `500 storage_error`, `502 ai_unavailable`/`ai_bad_response`, `504 ai_timeout`. On an AI error the uploaded photo is deleted again.

> **Upload size on Vercel:** Vercel rejects request bodies over **4.5 MB** before they reach this code. Shrink photos in the app before uploading. The AI only needs about 1024 px: with `expo-image-manipulator`, resize to a width of 1280 at JPEG quality 0.7, which gives roughly 200 to 400 KB. Doing so also avoids HEIC entirely.

---

## POST /api/confirm-log

Saves the lines staff confirmed, edited or not. Every line is written in **one** database statement: either all lines are saved or none are.

- Each saved line gets `confirmed_by_person: true` and `confirmed_at` set to now.
- A **possible duplicate** is still saved, but `duplicate_of` points at the original log and the response sets `possibleDuplicate: true`. A line counts as a possible duplicate when either:
  - the same `photoPath` was already confirmed, or
  - the same item with the same quantity was confirmed in the last 5 minutes.

```bash
curl -X POST http://localhost:3000/api/confirm-log \
  -H "Content-Type: application/json" \
  -d '{
    "shopId": "92cc4e83-9f33-45b6-87fb-e49f923e4f20",
    "photoPath": "92cc4e83-9f33-45b6-87fb-e49f923e4f20/8e3b5b5d-8f8f-408a-9204-677b11716458.jpg",
    "lines": [
      { "item_id": "49226a23-bd00-493e-97b6-3ae02a057479", "item_name": "Croissant", "quantity": 3, "unit_cost_cents": 95, "confidence": 0.8 },
      { "item_id": null, "item_name": "passionfruit bun", "quantity": 6, "unit_cost_cents": null, "confidence": 0.9 }
    ]
  }'
```

| Field | Type | Notes |
|---|---|---|
| `shopId` | UUID | |
| `photoPath` | string or `null` | Exactly as returned by `/api/log-photo`. Omit it or send `null` for a log without a photo. |
| `lines` | 1 to 50 lines | |
| `lines[].item_id` | UUID or `null` | Must be on this shop's price list. |
| `lines[].item_name` | string, 1 to 80 characters | |
| `lines[].quantity` | positive integer, or `null` (unknown) | `0` is rejected. |
| `lines[].unit_cost_cents` | integer ≥ 0, or `null` (unknown) | |
| `lines[].confidence` | 0 to 1, or `null`; optional | The AI's confidence. Send `null` for a hand-entered line. |

Any extra fields, such as `total_cost_cents` or `match` from the draft, are ignored. The database computes the totals.

**201**
```json
{
  "saved": 2,
  "possibleDuplicate": false,
  "logs": [
    {
      "id": "f3f8632b-9d32-453d-a475-591ebb9fbbf5",
      "item_id": "49226a23-bd00-493e-97b6-3ae02a057479",
      "item_name": "Croissant",
      "quantity": 3,
      "unit_cost_cents": 95,
      "total_cost_cents": 285,
      "confidence": 0.8,
      "photo_path": "92cc4e83-.../8e3b5b5d-....jpg",
      "confirmed_by_person": true,
      "confirmed_at": "2026-11-28T23:07:36.747+00:00",
      "duplicate_of": null,
      "duplicate_reason": null,
      "is_sample": true
    }
  ],
  "total_cost_cents": 285,
  "total_is_complete": false
}
```

- `duplicate_reason` is `"same_photo"`, `"same_item_and_quantity_within_5_minutes"` or `null`. When `possibleDuplicate` is `true`, tell staff "This looks like it was already logged".
- `total_cost_cents` covers the non-duplicate lines saved in this request. It is `null` if none of them has a known cost.

Errors: `400 validation_error`/`invalid_json`/`unknown_item`, `404 shop_not_found`, `500 database_error` (nothing saved).

---

## GET /api/logs/today?shopId=

Today's confirmed logs, newest first. "Today" means the America/Toronto calendar day. Each photo gets a signed link that lasts 10 minutes.

```bash
curl "http://localhost:3000/api/logs/today?shopId=92cc4e83-9f33-45b6-87fb-e49f923e4f20"
```

**200**
```json
{
  "shopId": "92cc4e83-9f33-45b6-87fb-e49f923e4f20",
  "date": "2026-11-28",
  "timezone": "America/Toronto",
  "currency": "CAD",
  "logs": [
    {
      "id": "f3f8632b-9d32-453d-a475-591ebb9fbbf5",
      "item_id": "49226a23-bd00-493e-97b6-3ae02a057479",
      "item_name": "Croissant",
      "quantity": 3,
      "unit_cost_cents": 95,
      "total_cost_cents": 285,
      "confidence": 0.8,
      "photo_path": "92cc4e83-.../8e3b5b5d-....jpg",
      "photo_url": "https://<project>.supabase.co/storage/v1/object/sign/photos/...?token=...",
      "logged_at": "2026-11-28T23:07:36.747+00:00",
      "confirmed_at": "2026-11-28T23:07:36.747+00:00",
      "duplicate_of": null,
      "is_duplicate": false,
      "is_sample": true
    }
  ],
  "totals": {
    "total_cost_cents": 3120,
    "total_is_complete": false,
    "log_count": 12,
    "unknown_count": 1,
    "duplicates_excluded": 2
  },
  "photo_url_expires_in_seconds": 600,
  "warnings": []
}
```

- `photo_url` is `null` when a log has no photo. All sample logs are in this case.
- `totals` leave out duplicates and unknown costs. `unknown_count` says how many costs are unknown.

Errors: `400 validation_error`, `404 shop_not_found`, `500 database_error`.

---

## GET /api/report/weekly?shopId=

Covers the last 7 days: today and the 6 days before it, in America/Toronto. Duplicates are excluded. The numbers are always returned. The AI suggestion is extra: if the AI fails, `suggestion` is `null` and `suggestion_unavailable_reason` explains why.

```bash
curl "http://localhost:3000/api/report/weekly?shopId=92cc4e83-9f33-45b6-87fb-e49f923e4f20"
```

**200**
```json
{
  "shopId": "92cc4e83-9f33-45b6-87fb-e49f923e4f20",
  "currency": "CAD",
  "is_sample": true,
  "period": { "from": "2026-11-22", "to": "2026-11-28", "days": 7, "timezone": "America/Toronto" },
  "total_cost_cents": 19475,
  "total_is_complete": false,
  "log_count": 70,
  "unknown": { "count": 2, "unknown_quantity": 1, "unknown_price": 1 },
  "duplicates_excluded": 3,
  "daily": [
    { "date": "2026-11-22", "weekday": "Sunday", "total_cost_cents": 3080, "log_count": 10, "unknown_count": 0 },
    { "date": "2026-11-23", "weekday": "Monday", "total_cost_cents": 4145, "log_count": 10, "unknown_count": 0 }
  ],
  "worst_day": { "date": "2026-11-23", "weekday": "Monday", "total_cost_cents": 4145 },
  "top_items": [
    {
      "item_id": "…",
      "item_name": "Turkey Sandwich",
      "quantity": 17,
      "unknown_quantity_count": 0,
      "total_cost_cents": 7225,
      "share_of_total_percent": 37,
      "worst_day": { "date": "2026-11-23", "weekday": "Monday", "quantity": 4 },
      "average_per_day": 2
    }
  ],
  "suggestion": "Reduce turkey sandwiches made on Mondays by 4.",
  "suggestion_model": "spur-gemma4",
  "suggestion_unavailable_reason": null
}
```

| Field | Meaning |
|---|---|
| `total_cost_cents` | Known waste cost for the 7 days. A minimum when `total_is_complete` is `false`. |
| `unknown` | How many logs have an unknown quantity or price. Show it, for example "2 items without a cost". |
| `daily` | Always 7 entries, oldest first. `total_cost_cents` is `0` when nothing was logged that day, and `null` when logs exist but none has a known cost. |
| `worst_day` | The day with the highest known cost, or `null` if there is no cost data. |
| `top_items` | Up to 3 items by known cost, highest first. |
| `suggestion` | One short, specific sentence, or `null`. It is checked on the server: a suggestion that uses any number not in the data is rejected and retried once. |
| `suggestion_unavailable_reason` | Set when `suggestion` is `null`. Possible causes: no data this week, AI timeout, AI unavailable, or an invalid answer. |

**Timing:** usually about 1 to 2 s. If the AI is down, the numbers still come back after at most about 40 s.

Errors: `400 validation_error`, `404 shop_not_found`, `500 database_error`.

---

## CORS

- **Native apps:** CORS doesn't apply, because the Expo app on a phone sends no `Origin` header.
- **Browsers allowed by default:** `http://localhost:3000` (Next dev), `http://localhost:8081` and `http://localhost:19006` (Expo web), plus this deployment's own Vercel URL.
- **More origins:** add them with the `CORS_ALLOWED_ORIGINS` environment variable, comma-separated.

## AI models

All model names are in [`src/lib/ai/models.ts`](src/lib/ai/models.ts). Each AI call has a 20 s limit and is retried once with the fallback model.

| Use | Primary | Fallback | Notes |
|---|---|---|---|
| Photo to items | `spur-vision` (Qwen2.5-VL-7B) | `spur-vision` | The only Spur model that accepts images. |
| Weekly suggestion | `spur-gemma4` (Gemma 4 31B) | `spur-chat-large` (Llama 3.3 70B) | |

Spur's gateway counts images as text tokens (32k limit), so the server shrinks every photo to under about 72,000 base64 characters before sending it.

## Security notes

- The Supabase **service role key** and the **Spur key** live only on the server: in `web/.env.local` locally and in Vercel's environment variables in production. Never put them in the Expo app.
- **There is no authentication yet.** Anyone who knows the URL and a `shopId` can read and write that shop's data, and anyone can call `/api/demo/reset`. That is acceptable for a hackathon demo with sample data, but it must be fixed before real cafés use Crumb.
