# Crumb web

The public website and the backend API for Crumb. See the root `CLAUDE.md` for conventions and [`API.md`](API.md) for every route.

## Setup

1. Create `web/.env.local`. It is git-ignored; never commit it.
   ```
   SUPABASE_URL=https://<project>.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=<service role key>
   SPUR_API_KEY=<spur key>
   ```
2. Install, then seed the demo data:
   ```bash
   npm install
   npm run seed
   ```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server at http://localhost:3000 |
| `npm run seed` | Creates or resets the sample shop, "Maple Street Bakery", with 3 weeks of logs. Safe to re-run. |
| `npm test` | All tests, ending with a pass/fail summary of the judging scenarios. The live tests need `.env.local`, and are skipped without it. |
| `npm run typecheck` | TypeScript check |
| `npm run build` | Production build |

## Deploying on Vercel

1. Set the Root Directory to `web`.
2. Add `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `SPUR_API_KEY` as environment variables.
3. Optionally, add `CORS_ALLOWED_ORIGINS` for any other browser origin.
