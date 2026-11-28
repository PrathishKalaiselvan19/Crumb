import { z } from "zod";
import { AiError } from "@/lib/ai/client";
import { buildSuggestionFacts, generateSuggestion } from "@/lib/ai/suggest";
import { getShopOr404 } from "@/lib/db";
import { dbError, parseQuery, uuid } from "@/lib/http";
import { route } from "@/lib/route";
import { buildWeeklyNumbers, type ReportLog } from "@/lib/report";
import { getSupabase } from "@/lib/supabase-server";
import { lastLocalDays } from "@/lib/time";

// Up to two 20 s AI attempts.
export const maxDuration = 60;

/**
 * GET /api/report/weekly?shopId=...
 * The last 7 local days (today and the 6 before it). Duplicates excluded.
 * The numbers are always returned; if the AI fails, suggestion is null and
 * suggestion_unavailable_reason says why.
 */
export const GET = route(async (request: Request) => {
  const { shopId } = parseQuery(request, z.object({ shopId: uuid() }));
  const supabase = getSupabase();
  const shop = await getShopOr404(supabase, shopId);
  const days = lastLocalDays(7, new Date(), shop.timezone);

  const { data, error } = await supabase
    .from("waste_logs")
    .select("id, item_id, item_name, quantity, unit_price_cents, total_cost_cents, duplicate_of, logged_at")
    .eq("shop_id", shop.id)
    .eq("confirmed_by_person", true)
    .gte("logged_at", days[0].start.toISOString())
    .lt("logged_at", days[days.length - 1].end.toISOString())
    .order("logged_at", { ascending: true });
  if (error) throw dbError(error, "load the week's logs");

  const numbers = buildWeeklyNumbers(data as ReportLog[], days, shop.timezone);

  let suggestion: string | null = null;
  let suggestion_model: string | null = null;
  let suggestion_unavailable_reason: string | null = null;

  if (numbers.log_count === 0) {
    suggestion_unavailable_reason = "No confirmed waste logs in the last 7 days, so there is nothing to base a suggestion on.";
  } else if (numbers.top_items.length === 0) {
    suggestion_unavailable_reason = "None of this week's logs has a known cost yet, so there is nothing reliable to suggest.";
  } else {
    try {
      const result = await generateSuggestion(buildSuggestionFacts(numbers));
      suggestion = result.value;
      suggestion_model = result.model;
    } catch (err) {
      if (!(err instanceof AiError)) throw err;
      suggestion_unavailable_reason = err.message;
    }
  }

  return Response.json({
    shopId: shop.id,
    currency: "CAD",
    is_sample: shop.is_sample,
    ...numbers,
    suggestion,
    suggestion_model,
    suggestion_unavailable_reason,
  });
});
