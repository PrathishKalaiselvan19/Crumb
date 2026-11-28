/**
 * Matches names from the AI ("croissants", "cinnamon roll") to the shop's
 * price list ("Croissant", "Cinnamon Bun").
 *
 * Order: exact name (ignoring case, punctuation and simple plurals), then a
 * synonym, then a unique partial match ("muffin" -> the shop's only muffin).
 * Anything else stays unmatched, and its price stays null: never 0.
 */

export type PriceListItem = {
  id: string;
  name: string;
  price_cents: number | null;
  is_active?: boolean;
};

export type MatchKind = "exact" | "synonym" | "partial";

export type MatchResult = { item: PriceListItem; kind: MatchKind } | null;

/** Groups of names that mean the same thing. Compared after normalising. */
const SYNONYM_GROUPS: string[][] = [
  ["cinnamon bun", "cinnamon roll", "cinnamon swirl"],
  ["chocolate chip cookie", "choc chip cookie", "chocolate cookie", "chocolate chunk cookie"],
  ["soup of the day", "soup", "daily soup", "bowl of soup", "soup bowl"],
  ["garden salad", "green salad", "side salad", "salad", "mixed salad"],
  ["sourdough loaf", "sourdough", "sourdough bread", "loaf of sourdough", "sourdough bread loaf"],
  ["plain bagel", "bagel"],
  ["turkey sandwich", "turkey sub", "turkey club", "turkey club sandwich"],
  ["pain au chocolat", "chocolate croissant"],
  ["doughnut", "donut"],
];

const IRREGULAR: Record<string, string> = {
  loaves: "loaf",
  halves: "half",
  knives: "knife",
  leaves: "leaf",
  teeth: "tooth",
  geese: "goose",
  mice: "mouse",
};

/** Lowercase, strip accents and punctuation, collapse spaces. */
export function normalizeName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Possible singular forms of a word, including the word itself. */
function wordForms(word: string): Set<string> {
  const forms = new Set([word]);
  if (IRREGULAR[word]) forms.add(IRREGULAR[word]);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") && !word.endsWith("us") && !word.endsWith("is")) {
    forms.add(word.slice(0, -1)); // scones -> scone, cookies -> cookie
  }
  if (word.length > 4 && word.endsWith("es")) forms.add(word.slice(0, -2)); // sandwiches -> sandwich
  if (word.length > 4 && word.endsWith("ies")) forms.add(word.slice(0, -3) + "y"); // berries -> berry
  if (word.length > 4 && word.endsWith("ves")) forms.add(word.slice(0, -3) + "f"); // shelves -> shelf
  return forms;
}

function wordsMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const fa = wordForms(a);
  for (const f of wordForms(b)) if (fa.has(f)) return true;
  return false;
}

function words(name: string): string[] {
  return normalizeName(name).split(" ").filter(Boolean);
}

/** True if both names have the same words, allowing simple plurals. */
export function sameName(a: string, b: string): boolean {
  const wa = words(a);
  const wb = words(b);
  return wa.length > 0 && wa.length === wb.length && wa.every((w, i) => wordsMatch(w, wb[i]));
}

/** Every word of `small` appears in `big` (plural-aware). */
function containsAllWords(big: string, small: string): boolean {
  const wb = words(big);
  const ws = words(small);
  return ws.length > 0 && ws.every((w) => wb.some((x) => wordsMatch(w, x)));
}

function synonymGroupOf(name: string): string[] | null {
  return SYNONYM_GROUPS.find((group) => group.some((g) => sameName(g, name))) ?? null;
}

export function matchItem(aiName: string, priceList: PriceListItem[]): MatchResult {
  const candidates = priceList.filter((i) => i.is_active !== false);
  if (normalizeName(aiName) === "") return null;

  const exact = candidates.find((i) => sameName(i.name, aiName));
  if (exact) return { item: exact, kind: "exact" };

  const group = synonymGroupOf(aiName);
  if (group) {
    const syn = candidates.find((i) => group.some((g) => sameName(g, i.name)));
    if (syn) return { item: syn, kind: "synonym" };
  }

  // "muffin" -> "Blueberry Muffin", or "butter croissant" -> "Croissant",
  // but only when exactly one item fits, to avoid guessing.
  const partial = candidates.filter((i) => containsAllWords(i.name, aiName) || containsAllWords(aiName, i.name));
  if (partial.length === 1) return { item: partial[0], kind: "partial" };

  return null;
}
