import "server-only";

import OpenAI, { APIConnectionTimeoutError, APIError, APIUserAbortError } from "openai";
import type { ChatCompletionCreateParamsNonStreaming } from "openai/resources/chat/completions";
import { requireEnv } from "../env";
import { AI_TIMEOUT_MS, SPUR_BASE_URL } from "./models";

let client: OpenAI | null = null;

/** OpenAI SDK pointed at Spur. Retries are handled by chatWithFallback, not the SDK. */
export function getAi(): OpenAI {
  if (!client) {
    client = new OpenAI({
      apiKey: requireEnv("SPUR_API_KEY"),
      baseURL: SPUR_BASE_URL,
      timeout: AI_TIMEOUT_MS,
      maxRetries: 0,
    });
  }
  return client;
}

export type AiFailureKind = "timeout" | "unavailable" | "bad_response";

export class AiError extends Error {
  constructor(
    public readonly kind: AiFailureKind,
    message: string,
    public readonly attempts: AiAttempt[] = [],
  ) {
    super(message);
    this.name = "AiError";
  }
}

export type AiAttempt = {
  model: string;
  ms: number;
  ok: boolean;
  failure?: AiFailureKind;
  detail?: string;
};

/** Thrown by a `parse` callback when the model's reply is unusable. */
export class AiParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiParseError";
  }
}

type FallbackOptions<T> = {
  models: { primary: string; fallback: string };
  /** Builds the request for one attempt. `previousError` is set on the retry. */
  build: (model: string, previousError?: string) => Omit<ChatCompletionCreateParamsNonStreaming, "model">;
  /** Turns the reply text into a value, or throws AiParseError. */
  parse: (content: string) => T;
};

export type AiResult<T> = { value: T; model: string; ms: number; attempts: AiAttempt[] };

/**
 * Calls the primary model with a 20 s limit. On timeout, API error or an
 * unusable reply, retries once with the fallback model. If both fail, throws
 * AiError. Never hangs longer than about 2 x AI_TIMEOUT_MS.
 */
export async function chatWithFallback<T>(opts: FallbackOptions<T>): Promise<AiResult<T>> {
  const attempts: AiAttempt[] = [];
  let lastKind: AiFailureKind = "unavailable";
  let previousError: string | undefined;

  for (const model of [opts.models.primary, opts.models.fallback]) {
    const started = Date.now();
    try {
      const completion = await getAi().chat.completions.create(
        { ...opts.build(model, previousError), model, stream: false },
        { timeout: AI_TIMEOUT_MS, maxRetries: 0, signal: AbortSignal.timeout(AI_TIMEOUT_MS) },
      );
      const content = completion.choices?.[0]?.message?.content;
      if (typeof content !== "string" || content.trim() === "") {
        throw new AiParseError("The model returned an empty reply.");
      }
      const value = opts.parse(content);
      const ms = Date.now() - started;
      attempts.push({ model, ms, ok: true });
      return { value, model, ms, attempts };
    } catch (error) {
      const ms = Date.now() - started;
      const { kind, detail } = classify(error);
      attempts.push({ model, ms, ok: false, failure: kind, detail });
      lastKind = kind;
      previousError = detail;
    }
  }

  const messages: Record<AiFailureKind, string> = {
    timeout: `The AI service did not answer within ${AI_TIMEOUT_MS / 1000} seconds, even after a retry.`,
    unavailable: "The AI service is unavailable right now, even after a retry.",
    bad_response: "The AI service replied, but not in a usable format, even after a retry.",
  };
  throw new AiError(lastKind, messages[lastKind], attempts);
}

function classify(error: unknown): { kind: AiFailureKind; detail: string } {
  if (error instanceof AiParseError) return { kind: "bad_response", detail: error.message };
  if (
    error instanceof APIConnectionTimeoutError ||
    error instanceof APIUserAbortError ||
    (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError"))
  ) {
    return { kind: "timeout", detail: "timed out" };
  }
  if (error instanceof APIError) {
    // Status and message only: never headers, which carry the API key.
    return { kind: "unavailable", detail: `HTTP ${error.status ?? "?"}: ${String(error.message).slice(0, 200)}` };
  }
  return { kind: "unavailable", detail: error instanceof Error ? error.message.slice(0, 200) : "unknown error" };
}
