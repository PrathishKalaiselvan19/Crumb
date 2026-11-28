import "server-only";

/**
 * Server-only environment variables. Values come from web/.env.local locally
 * and from Vercel's environment settings in production.
 * Never log these values; errors name the missing variable only.
 */
type ServerEnvName = "SUPABASE_URL" | "SUPABASE_SERVICE_ROLE_KEY" | "SPUR_API_KEY";

export function requireEnv(name: ServerEnvName): string {
  const value = process.env[name];
  if (!value || value.trim() === "") {
    throw new MissingEnvError(name);
  }
  return value.trim();
}

export class MissingEnvError extends Error {
  constructor(public readonly variable: ServerEnvName) {
    super(`Server is missing the ${variable} environment variable.`);
    this.name = "MissingEnvError";
  }
}
