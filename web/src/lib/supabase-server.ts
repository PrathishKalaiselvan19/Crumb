import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import WebSocket from "ws";
import { requireEnv } from "./env";

/**
 * Supabase client using the service role key. It bypasses Row Level Security,
 * so it must only ever run on the server. Never import this from a client
 * component or from the Expo app.
 */
let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (!client) {
    client = createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      // supabase-js needs a WebSocket class at start-up. Node 22+ (and Vercel)
      // have one built in; on Node 20 we lend it the `ws` package.
      ...(typeof globalThis.WebSocket === "undefined"
        ? { realtime: { transport: WebSocket as unknown as typeof globalThis.WebSocket } }
        : {}),
    });
  }
  return client;
}

export const PHOTOS_BUCKET = "photos";
