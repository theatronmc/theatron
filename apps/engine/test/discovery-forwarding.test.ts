import { expect, test } from "bun:test";
import { GET } from "../../community-panel/studio/src/app/.well-known/theatron-instance/route.ts";
import { launcherInstance } from "../src/shared/launcher-instance.ts";

test("a shared origin cannot send Studio through a second discovery hop", async () => {
  const previous = process.env.NEXT_PUBLIC_API_URL;
  let calls = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      calls++;
      if (calls > 1) return new Response(null, { status: 500 });
      return GET(request);
    },
  });
  try {
    process.env.NEXT_PUBLIC_API_URL = server.url.origin;
    const response = await GET(new Request(server.url));
    expect(response.status).toBe(502);
    expect(calls).toBe(1);
  } finally {
    server.stop(true);
    if (previous === undefined) delete process.env.NEXT_PUBLIC_API_URL;
    else process.env.NEXT_PUBLIC_API_URL = previous;
  }
});

test("remote discovery cannot point to a local HTTP panel", () => {
  expect(() => launcherInstance({
    apiOrigin: "https://api.example.test",
    panelOrigin: "http://localhost:3001",
    rootFingerprint: "a".repeat(64),
  })).toThrow("HTTPS");
});
