import { NextResponse, type NextRequest } from "next/server";

/**
 * CORS for /api/*.
 * - The Expo app on a phone sends no Origin header, so CORS does not apply to it.
 * - Browsers (the web app, Expo web during development) must be on the list.
 * Add more origins with CORS_ALLOWED_ORIGINS="https://a.com,https://b.com".
 */
const DEFAULT_ORIGINS = [
  "http://localhost:3000", // Next.js dev
  "http://localhost:8081", // Expo web (Metro)
  "http://localhost:19006", // Expo web (older port)
];

function allowedOrigins(): string[] {
  const extra = (process.env.CORS_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  const vercel = process.env.VERCEL_URL ? [`https://${process.env.VERCEL_URL}`] : [];
  return [...DEFAULT_ORIGINS, ...vercel, ...extra];
}

const CORS_HEADERS = {
  "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "600",
};

export function proxy(request: NextRequest) {
  const origin = request.headers.get("origin");
  const allowed = origin !== null && allowedOrigins().includes(origin);

  if (request.method === "OPTIONS") {
    return new NextResponse(null, {
      status: 204,
      headers: { ...(allowed ? { "Access-Control-Allow-Origin": origin } : {}), ...CORS_HEADERS, Vary: "Origin" },
    });
  }

  const response = NextResponse.next();
  if (allowed) {
    response.headers.set("Access-Control-Allow-Origin", origin);
    for (const [key, value] of Object.entries(CORS_HEADERS)) response.headers.set(key, value);
  }
  response.headers.append("Vary", "Origin");
  return response;
}

export const config = {
  matcher: "/api/:path*",
};
