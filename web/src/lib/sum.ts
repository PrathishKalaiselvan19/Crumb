/**
 * Adds up the known values. Unknown (null) values are left out, never counted as 0.
 * - no values at all -> 0 (nothing was logged, which is a real zero)
 * - values, but none known -> null (the total is unknown)
 */
export function sumKnownOrZero(values: Array<number | null>): number | null {
  if (values.length === 0) return 0;
  const known = values.filter((v): v is number => v !== null);
  if (known.length === 0) return null;
  return known.reduce((a, b) => a + b, 0);
}
