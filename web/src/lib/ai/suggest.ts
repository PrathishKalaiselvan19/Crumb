import "server-only";

import type { WeeklyNumbers } from "../report";
import { AiParseError, chatWithFallback } from "./client";
import { AI_MODELS } from "./models";

/**
 * The only numbers the model may use. Money is in dollars (as strings, e.g.
 * "88.20") because that is how the owner reads it.
 */
export type SuggestionFacts = {
  period: { from: string; to: string; days: number };
  total_waste_dollars: string;
  total_is_complete: boolean;
  logs_with_unknown_cost: number;
  worst_day: { weekday: string; waste_dollars: string } | null;
  days: Array<{ weekday: string; waste_dollars: string | null }>;
  top_items: Array<{
    item: string;
    quantity_wasted: number;
    waste_dollars: string | null;
    share_of_waste_percent: number | null;
    worst_day: string | null;
    quantity_on_worst_day: number | null;
    average_per_day: number;
    extra_on_worst_day_vs_average: number | null;
  }>;
};

export function buildSuggestionFacts(numbers: WeeklyNumbers): SuggestionFacts {
  return {
    period: { from: numbers.period.from, to: numbers.period.to, days: numbers.period.days },
    total_waste_dollars: dollars(numbers.total_cost_cents),
    total_is_complete: numbers.total_is_complete,
    logs_with_unknown_cost: numbers.unknown.count,
    worst_day: numbers.worst_day
      ? { weekday: numbers.worst_day.weekday, waste_dollars: dollars(numbers.worst_day.total_cost_cents) }
      : null,
    days: numbers.daily.map((d) => ({
      weekday: d.weekday,
      waste_dollars: d.total_cost_cents === null ? null : dollars(d.total_cost_cents),
    })),
    top_items: numbers.top_items.map((i) => ({
      item: i.item_name.toLowerCase(),
      quantity_wasted: i.quantity,
      waste_dollars: i.total_cost_cents === null ? null : dollars(i.total_cost_cents),
      share_of_waste_percent: i.share_of_total_percent,
      worst_day: i.worst_day?.weekday ?? null,
      quantity_on_worst_day: i.worst_day?.quantity ?? null,
      average_per_day: i.average_per_day,
      extra_on_worst_day_vs_average: i.worst_day ? Math.max(i.worst_day.quantity - i.average_per_day, 0) : null,
    })),
  };
}

const SYSTEM_PROMPT = `You help a café owner waste less food. You get one week of their waste data as JSON.
Write ONE short suggestion (at most 30 words) they can act on next week.
- Be specific: name the item and the day when the data supports it (e.g. "Bake about 5 fewer croissants on Mondays").
- Use ONLY numbers that appear in the data, exactly as written. Do not calculate new numbers or percentages.
- Money is Canadian dollars; write it like $88.20.
- Plain language. No emojis, no markdown, no quotation marks, no preamble.
Reply with the suggestion sentence only.`;

/** Asks the AI for one suggestion. Throws AiError if both models fail. */
export async function generateSuggestion(facts: SuggestionFacts) {
  const allowed = allowedNumbers(facts);
  return chatWithFallback({
    models: AI_MODELS.text,
    build: (_model, previousError) => ({
      temperature: 0.2,
      max_tokens: 200,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: JSON.stringify(facts) },
        ...(previousError
          ? [{ role: "user" as const, content: `Your previous answer was rejected: ${previousError} Try again.` }]
          : []),
      ],
    }),
    parse: (content) => {
      const text = cleanSuggestion(content);
      const check = checkSuggestion(text, allowed);
      if (!check.ok) throw new AiParseError(check.reason);
      return text;
    },
  });
}

export function cleanSuggestion(content: string): string {
  return content
    .replace(/<think>[\s\S]*?<\/think>/gi, "") // reasoning models
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/[*_`#]/g, "")
    .replace(/^\s*(suggestion|tip|recommendation)\s*:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .trim();
}

export function checkSuggestion(text: string, allowed: number[]): { ok: true } | { ok: false; reason: string } {
  if (text.length < 10) return { ok: false, reason: "The suggestion was empty or too short." };
  if (text.length > 300) return { ok: false, reason: "The suggestion was longer than 30 words." };
  const used = (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((s) => Number(s.replace(/,/g, "")));
  const invented = used.filter((n) => !allowed.some((a) => Math.abs(a - n) < 0.006 || Math.round(a) === n));
  if (invented.length > 0) {
    return { ok: false, reason: `It used numbers that are not in the data (${invented.join(", ")}).` };
  }
  return { ok: true };
}

/** Every number that appears anywhere in the facts. */
export function allowedNumbers(facts: unknown): number[] {
  const out: number[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "number" && Number.isFinite(v)) out.push(v);
    else if (typeof v === "string") for (const m of v.match(/\d+(?:\.\d+)?/g) ?? []) out.push(Number(m));
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(facts);
  return out;
}

function dollars(cents: number): string {
  return (cents / 100).toFixed(2);
}
