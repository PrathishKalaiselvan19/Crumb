/**
 * A tiny stand-in for the Supabase client, for simulating database failures.
 * `rows[table]` is returned by selects; `errors["insert:waste_logs"]` (etc.)
 * makes that operation fail.
 */
type Result = { data: unknown; error: { message: string; code?: string } | null };

export type FakeConfig = {
  rows?: Record<string, unknown[]>;
  errors?: Record<string, { message: string; code?: string }>;
};

export function fakeSupabase(config: FakeConfig) {
  const calls: string[] = [];

  function from(table: string) {
    let op = "select";
    const result = (single: boolean): Result => {
      calls.push(`${op}:${table}`);
      const error = config.errors?.[`${op}:${table}`];
      if (error) return { data: null, error };
      const rows = config.rows?.[table] ?? [];
      return { data: single ? (rows[0] ?? null) : rows, error: null };
    };
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "gte", "lt", "order", "limit"]) chain[m] = () => chain;
    for (const m of ["insert", "update", "delete", "upsert"]) {
      chain[m] = () => {
        op = m;
        return chain;
      };
    }
    chain.maybeSingle = () => Promise.resolve(result(true));
    chain.single = () => Promise.resolve(result(true));
    chain.then = (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(result(false)).then(resolve, reject);
    return chain;
  }

  const storage = {
    from: () => ({
      upload: async () => ({ data: null, error: config.errors?.["upload:photos"] ?? null }),
      remove: async () => ({ data: [], error: null }),
      list: async () => ({ data: [], error: null }),
      createSignedUrls: async () => ({ data: [], error: null }),
    }),
  };

  return { client: { from, storage }, calls };
}
