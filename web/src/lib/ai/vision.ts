import "server-only";

import { z } from "zod";
import { AiParseError, chatWithFallback } from "./client";
import { AI_MODELS } from "./models";

export type VisionLine = {
  item_name: string;
  /** Whole number seen, or null when the model could not count reliably. */
  quantity: number | null;
  /** 0 to 1. null if the model gave none (treated as low). */
  confidence: number | null;
};

/** Below this confidence the count is not trusted: quantity becomes null. */
export const MIN_CONFIDENCE = 0.6;

const SYSTEM_PROMPT = `You log food that a café is about to throw away. Look at the photo and list each kind of food item you can see.
Reply with JSON only, no prose, exactly this shape:
{"items":[{"item_name":"croissant","quantity":3,"confidence":0.9}]}
Rules:
- item_name: short, common, singular English name (e.g. "croissant", "blueberry muffin", "turkey sandwich").
- quantity: whole number of that item you can see. Use null if you cannot count it reliably (e.g. soup, a pile, items hidden).
- confidence: 0 to 1, how sure you are of BOTH the name and the count.
- Ignore plates, trays, signs, packaging and people.
- If there is no food, reply {"items":[]}.`;

/**
 * Identifies food in a photo. `imageDataUrl` must already be shrunk
 * (see prepareImageForVision). Retries once with the fallback model.
 *
 * The shop's price list is deliberately NOT sent to the model. Tested on
 * 2026-11-28: with the list, spur-vision forced matches (it called sugar buns
 * "sourdough loaf", inventing a cost); without it, unknown items stay
 * unmatched and lib/matching.ts links the names to the price list instead.
 */
export async function identifyFood(imageDataUrl: string) {
  return chatWithFallback({
    models: AI_MODELS.vision,
    build: () => ({
      temperature: 0,
      max_tokens: 800,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: [
            { type: "text", text: "List the food items in this photo as JSON." },
            { type: "image_url", image_url: { url: imageDataUrl } },
          ],
        },
      ],
    }),
    parse: parseVisionResponse,
  });
}

const rawLine = z.object({
  item_name: z.unknown(),
  quantity: z.unknown().optional(),
  confidence: z.unknown().optional(),
});

/**
 * Turns the model's reply into validated lines. Accepts {"items":[...]} or a
 * bare array, with or without ```json fences. Throws AiParseError if the reply
 * is not usable at all. Never invents a quantity: unclear counts and low
 * confidence give quantity null.
 */
export function parseVisionResponse(content: string): VisionLine[] {
  const json = extractJson(content);
  if (json === undefined) throw new AiParseError("The model's reply was not JSON.");

  const list = Array.isArray(json) ? json : (json as { items?: unknown })?.items;
  if (!Array.isArray(list)) throw new AiParseError('The model\'s reply had no "items" list.');

  const lines: VisionLine[] = [];
  for (const entry of list) {
    const parsed = rawLine.safeParse(entry);
    if (!parsed.success) continue;
    const name = typeof parsed.data.item_name === "string" ? parsed.data.item_name.trim().replace(/\s+/g, " ") : "";
    if (name === "" || name.length > 80) continue;

    const confidence = toConfidence(parsed.data.confidence);
    let quantity = toQuantity(parsed.data.quantity);
    if (confidence === null || confidence < MIN_CONFIDENCE) quantity = null;

    lines.push({ item_name: name.toLowerCase(), quantity, confidence });
  }
  return lines;
}

function extractJson(content: string): unknown {
  const cleaned = content.replace(/```(?:json)?/gi, "").trim();
  for (const candidate of [cleaned, slice(cleaned, "{", "}"), slice(cleaned, "[", "]")]) {
    if (!candidate) continue;
    try {
      return JSON.parse(candidate);
    } catch {
      // try the next candidate
    }
  }
  return undefined;
}

function slice(text: string, open: string, close: string): string | null {
  const start = text.indexOf(open);
  const end = text.lastIndexOf(close);
  return start >= 0 && end > start ? text.slice(start, end + 1) : null;
}

/** A positive whole number, or null. "3" is accepted; 2.5, 0, "a few" are not. */
function toQuantity(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\s*\d+\s*$/.test(value) ? Number(value) : NaN;
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0 || n > 10_000) return null;
  return n;
}

/** 0 to 1. Accepts percentages like 85 -> 0.85. Anything else -> null. */
function toConfidence(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n) || n < 0) return null;
  if (n <= 1) return round3(n);
  if (n <= 100) return round3(n / 100);
  return null;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
