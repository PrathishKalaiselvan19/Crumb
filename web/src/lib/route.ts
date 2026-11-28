import "server-only";

import { unstable_rethrow } from "next/navigation";
import { toErrorResponse } from "./http";

/**
 * Wraps a route handler so every failure becomes a clear JSON error.
 * Kept apart from http.ts because next/navigation only loads inside Next.js,
 * and scripts (like the seed) import http.ts.
 */
export function route<Args extends unknown[]>(handler: (...args: Args) => Promise<Response>) {
  return async (...args: Args): Promise<Response> => {
    try {
      return await handler(...args);
    } catch (error) {
      unstable_rethrow(error); // let Next.js handle its own internal signals
      return toErrorResponse(error);
    }
  };
}
