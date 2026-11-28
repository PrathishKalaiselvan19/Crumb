/**
 * The app talks only to the Crumb web backend (web/src/app/api/*).
 * Never put API keys in this app: anything in EXPO_PUBLIC_* is bundled
 * into the app and readable by anyone. Secrets live in web/.env only.
 */
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:3000";

export function apiUrl(path: `/api/${string}`) {
  return `${API_URL}${path}`;
}
