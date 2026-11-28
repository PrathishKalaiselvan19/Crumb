# Crumb

**Every crumb counts.** Crumb helps cafés see what their food waste costs.

## What it does

1. Café staff photograph food just before binning it.
2. AI identifies each item and how many there are.
3. The app adds the cost of each item from the café's prices.
4. Staff review, correct if needed, confirm, and save.
5. The owner gets a weekly report: what was wasted, how much, and what it cost.

**Later feature, not built yet: "Last Call."** Leftovers near closing time are offered cheaply to nearby students instead of being binned.

## Repo layout

```
web/   Next.js (App Router, TypeScript, Tailwind v4). Public website + backend API (/api/*). Deployed on Vercel.
app/   Expo (Expo Router, TypeScript). Phone app for staff and owners.
```

Each project has its own `package.json` and `node_modules`. Run commands from inside `web/` or `app/`.
Both have an `AGENTS.md` written by their framework: Next.js 16 and Expo SDK 58 differ from older versions, so check the bundled docs before using an API from memory.

## Hard rules

- **No API keys in the Expo app, ever.** Anything in `app/` (including `EXPO_PUBLIC_*` variables) ships inside the app and can be read by anyone. All secrets (AI provider keys, database credentials) live in `web/.env.local` locally and in Vercel environment variables in production. The app calls the web backend's `/api/*` routes, and only the backend calls third-party services.
- **Never commit `.env` files.** The root `.gitignore` ignores them all.
- **Money is CAD.** Format with `Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" })`. Store amounts as integer cents.
- **Time is America/Toronto.** Store timestamps in UTC; display them and work out day/week boundaries (for example, the weekly report) in `America/Toronto`.
- **Demo data is labelled "Sample".** Any seeded or fake data must show a visible "Sample" label wherever it appears.
- **Unknown is not zero.** If a value is missing (a price not set, a count the AI could not determine), show it as unknown, such as "—" or "Price not set", never as `0` or `$0.00`. Use `null` for unknown in data and types, and leave unknowns out of totals while saying the total is incomplete.

## Design (app and web)

Colours: use only these. No gradients. No emojis anywhere in the UI or copy.

| Token      | Hex       | Use                     |
|------------|-----------|-------------------------|
| background | `#FBF7F0` | Screen background       |
| card       | `#FFFFFF` | Cards, sheets           |
| text       | `#2B1D14` | Primary text            |
| muted      | `#7A6A5D` | Secondary text, borders |
| accent     | `#C2522D` | Primary actions, brand  |
| success    | `#5B7F5A` | Saved, confirmed        |
| warning    | `#C98A1B` | Needs review            |

Fonts: **Fraunces** for display and headings, **Manrope** for body and UI.

- App: tokens live in `app/tailwind.config.js` (React Native Reusables names: `bg-background`, `bg-card`, `text-foreground`, `text-muted-foreground`, `bg-primary`, `text-success`, `text-warning`, `border-border`). Raw hex values for icons and navigation are in `app/src/lib/theme.ts`. Font classes: `font-display`, `font-display-regular`, `font-sans`, `font-sans-medium`, `font-sans-semibold`, `font-sans-bold`.
- Web: the same tokens are in `web/src/app/globals.css` (`@theme`), with `font-serif` (Fraunces) and `font-sans` (Manrope).

## App stack (`app/`)

- Expo SDK 58, Expo Router. Routes are in `app/src/app/`; other code is in `app/src/components`, `app/src/lib`.
- NativeWind v4 (Tailwind v3) for styling. Config is in `tailwind.config.js`, `global.css`, `babel.config.js` and `metro.config.js`.
- React Native Reusables-style components in `app/src/components/ui/` (`components.json` is set up for its CLI). Utilities `cn()` are in `app/src/lib/utils.ts`.
- Animation: Moti on Reanimated 4. Use `FadeIn` (`app/src/components/fade-in.tsx`) for simple entrances.
- Icons: `lucide-react-native`. Colour icons via `colors` from `@/lib/theme`.
- Fonts: `@expo-google-fonts/fraunces` and `@expo-google-fonts/manrope`, loaded in `app/src/app/_layout.tsx`.
- Backend URL: `EXPO_PUBLIC_API_URL` (defaults to `http://localhost:3000`). Use `apiUrl("/api/...")` from `app/src/lib/api.ts`.
- Add packages with `npx expo install <pkg>` so versions match the SDK.

## Web stack (`web/`)

- Next.js 16, App Router, `src/` directory, Tailwind v4.
- **Backend:** route handlers in `web/src/app/api/*/route.ts`. Every route, with request and response shapes and error codes, is documented in [`web/API.md`](web/API.md). Keep it in sync when a route changes.
- **Shared server code** in `web/src/lib/`:
  - `supabase-server.ts`: service-role client (server only).
  - `ai/models.ts`: **every AI model name**; change models here only.
  - `ai/client.ts`: Spur client, with a 20 s timeout and one retry on the fallback model.
  - `ai/vision.ts` and `ai/suggest.ts`: the two AI tasks.
  - `matching.ts`: AI names to the price list.
  - `draft.ts`, `duplicates.ts`, `report.ts`: drafts, duplicate checks and the weekly numbers.
  - `seed.ts`: demo data.
  - `time.ts`: America/Toronto day boundaries.
  - `http.ts`: JSON errors and zod parsing.
- Wrap every route handler in `route(...)` from `lib/http.ts`. Validate input with zod. Throw `ApiError` for expected failures. Only return 2xx after the database confirmed the write.
- AI rules:
  - `spur-vision` is the only Spur model that reads images. Photos must be shrunk to fit Spur's 32k-token limit (`lib/image.ts`).
  - Do not send the price list to the vision model: it forces wrong matches.
  - Avoid `spur-glm-5-3` and `spur-auto`/`hari-rlm`; they are overloaded.
- CORS for browsers is in `web/src/proxy.ts` (Next 16's name for middleware).
- **Do not build UI in `web/` or `app/`** unless asked. The UI is designed separately against `web/API.md`.

## Database (Supabase)

- Schema is in `supabase/schema.sql` (idempotent; run it in the Supabase SQL Editor). Tables: `shops`, `items` (price list), `waste_logs` (one row per item line; rows from one photo share `photo_path`).
- Changes to an existing database go in `supabase/migrations/NNN_name.sql` (also idempotent, ending with a status `select`). Fold the same change into `schema.sql` for fresh installs.
- Money columns end in `_cents` (integer, CAD). `items.price_cents` is the item's unit **cost to the café**. `waste_logs.total_cost_cents` is generated and is `NULL` when quantity or price is unknown.
- `items.price_updated_at` is set by a trigger when `price_cents` changes. A price is "stale" after 90 days.
- `waste_logs` columns:
  - `ai_confidence`: 0 to 1; NULL if entered by hand.
  - `confirmed_by_person`: boolean; true together with `confirmed_at`; false/NULL = draft.
  - `duplicate_of`: exclude from totals.
  - `unit_price_cents`: price at the time of logging.
- Every table has `is_sample`; show "Sample" for those rows. The demo shop is "Maple Street Bakery". `npm run seed` or `POST /api/demo/reset` rebuilds it.
- RLS is on with no policies. Only the web backend accesses the database, with `SUPABASE_SERVICE_ROLE_KEY` in `web/.env.local` / Vercel. Never put Supabase keys in `app/`.
- Photos go in the private `photos` bucket at `<shop_id>/<uuid>.jpg`. The backend hands the app short-lived signed URLs.

## Commands

```bash
# web
cd web && npm run dev       # http://localhost:3000
cd web && npm run build
cd web && npm run lint
cd web && npm run typecheck
cd web && npm run seed      # (re)create the sample shop + 3 weeks of logs
cd web && npm test          # unit + simulated failures + live tests (live ones need web/.env.local)

# app
cd app && npx expo start   # scan QR with Expo Go
cd app && npm run typecheck
cd app && npx expo-doctor
```

## Status

- Backend API: built and tested (see `web/API.md`).
- UI: placeholder only (web home page, app home screen). Do not build other screens until asked.
