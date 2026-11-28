import "server-only";

import type { PostgrestError } from "@supabase/supabase-js";
import { z, type ZodType } from "zod";
import { AiError } from "./ai/client";
import { MissingEnvError } from "./env";

/**
 * Every error response has this shape:
 *   { "error": { "code": "validation_error", "message": "...", "details": ... } }
 */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function errorResponse(status: number, code: string, message: string, details?: unknown): Response {
  return Response.json({ error: { code, message, ...(details === undefined ? {} : { details }) } }, { status });
}

export function toErrorResponse(error: unknown): Response {
  if (error instanceof ApiError) {
    return errorResponse(error.status, error.code, error.message, error.details);
  }
  if (error instanceof AiError) {
    const status = error.kind === "timeout" ? 504 : 502;
    const code = error.kind === "timeout" ? "ai_timeout" : error.kind === "bad_response" ? "ai_bad_response" : "ai_unavailable";
    return errorResponse(status, code, error.message, {
      attempts: error.attempts.map(({ model, ms, failure }) => ({ model, ms, failure })),
    });
  }
  if (error instanceof MissingEnvError) {
    console.error(`[crumb] ${error.message}`);
    return errorResponse(500, "server_misconfigured", error.message);
  }
  console.error("[crumb] Unexpected error:", error instanceof Error ? error.message : error);
  return errorResponse(500, "internal_error", "Something went wrong on the server. Nothing was saved.");
}

/** Turns a Supabase/Postgres error into an ApiError with a helpful message. */
export function dbError(error: PostgrestError | { message: string; code?: string }, action: string): ApiError {
  console.error(`[crumb] Database error while trying to ${action}:`, error.code ?? "", error.message);
  switch (error.code) {
    case "23505":
      return new ApiError(409, "conflict", `Could not ${action}: it already exists.`);
    case "23503":
      return new ApiError(400, "invalid_reference", `Could not ${action}: it refers to something that does not exist.`);
    case "23514":
    case "22P02":
      return new ApiError(400, "invalid_value", `Could not ${action}: a value is not allowed.`);
    default:
      return new ApiError(500, "database_error", `Could not ${action} because the database returned an error. Nothing was saved.`);
  }
}

function zodDetails(error: z.ZodError) {
  return error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
}

export async function parseJsonBody<T>(request: Request, schema: ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ApiError(400, "invalid_json", "The request body must be valid JSON.");
  }
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new ApiError(400, "validation_error", "The request body is not valid.", zodDetails(result.error));
  }
  return result.data;
}

export function parseQuery<T>(request: Request, schema: ZodType<T>): T {
  const params = Object.fromEntries(new URL(request.url).searchParams.entries());
  const result = schema.safeParse(params);
  if (!result.success) {
    throw new ApiError(400, "validation_error", "The query string is not valid.", zodDetails(result.error));
  }
  return result.data;
}

export const uuid = () => z.string().uuid({ message: "Must be a valid id (UUID)." });
