import { route } from "@/lib/route";
import { seedDemoData } from "@/lib/seed";
import { getSupabase } from "@/lib/supabase-server";

export const maxDuration = 60;

/**
 * POST /api/demo/reset
 * Puts the sample shop back to its starting state: deletes all of its waste
 * logs and demo photos, resets its price list, and re-inserts the seed logs.
 * Only the sample shop ("Maple Street Bakery", is_sample = true) is touched.
 */
export const POST = route(async () => {
  const summary = await seedDemoData(getSupabase());
  return Response.json({ reset: true, ...summary });
});
