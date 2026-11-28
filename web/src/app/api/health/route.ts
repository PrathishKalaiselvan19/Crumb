// GET /api/health: lets the Expo app check it can reach the backend.
export function GET() {
  return Response.json({ ok: true, service: "crumb" });
}
