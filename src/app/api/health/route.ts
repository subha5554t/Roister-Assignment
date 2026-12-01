export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({
    ok: true,
    service: "roister-lead-qualifier",
    timestamp: new Date().toISOString(),
  });
}
