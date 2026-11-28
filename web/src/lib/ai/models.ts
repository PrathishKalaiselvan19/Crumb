/**
 * Every AI model name Crumb uses. Change them here only.
 *
 * Measured on 2026-11-28 against https://ai.spuric.com/v1:
 *   - spur-vision (Qwen2.5-VL-7B): reads images. 0.4 to 1.6 s per photo,
 *     same answer each run at temperature 0. The ONLY Spur model that accepted images.
 *   - spur-gemma4 (Gemma 4 31B): listed as multimodal but the server replies
 *     "gemma-4-31b is not a multimodal model". Text works and is fast (0.2 to 0.6 s).
 *   - spur-chat-large (Llama 3.3 70B): text, 0.7 to 1.0 s.
 *   - Avoid spur-glm-5-3 and spur-auto / hari-rlm: overloaded at the event.
 *
 * Spur's gateway rejects any request over 32k tokens and counts a base64
 * image as text (about 3 characters per token), so photos are shrunk to
 * MAX_IMAGE_BASE64_CHARS before sending (see lib/image.ts).
 */
export const AI_MODELS = {
  vision: {
    primary: "spur-vision",
    // No second vision model is available, so the retry uses the same one.
    fallback: "spur-vision",
  },
  text: {
    primary: "spur-gemma4",
    fallback: "spur-chat-large",
  },
} as const;

export const SPUR_BASE_URL = "https://ai.spuric.com/v1";

/** Hard limit for every single AI call. One retry (with the fallback) follows a failure. */
export const AI_TIMEOUT_MS = 20_000;

/** Base64 image budget: about 24k tokens, leaving room for the prompt and reply. */
export const MAX_IMAGE_BASE64_CHARS = 72_000;
