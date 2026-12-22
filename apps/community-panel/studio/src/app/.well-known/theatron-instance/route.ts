import { env } from "@/config/env";

export const dynamic = "force-dynamic";

const forwarded = "x-theatron-discovery-forwarded";

export async function GET(request: Request) {
  if (request.headers.has(forwarded)) return new Response(null, { status: 502 });
  const origin = env.API_URL;
  if (!origin) return new Response(null, { status: 404 });
  try {
    const result = await fetch(new URL("/.well-known/theatron-instance", origin), {
      headers: { [forwarded]: "1" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (result.status === 404) return new Response(null, { status: 404 });
    if (!result.ok) throw new Error("Discovery unavailable");
    return Response.json(await result.json(), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return new Response(null, { status: 502 });
  }
}
