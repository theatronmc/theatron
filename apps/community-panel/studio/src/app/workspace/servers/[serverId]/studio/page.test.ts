import { expect, mock, test } from "bun:test";

// Bun cannot read the named exports of next/navigation as an ES module, because the package
// replaces its exports object when it loads. Serve the same functions from the file behind it.
const navigation = await import("next/dist/client/components/navigation");
void mock.module("next/navigation", () => navigation);
const { default: ServerStudioPage } = await import("./page");

const serverId = "550e8400-e29b-41d4-a716-446655440000";

async function destination(id: string, query: Record<string, string>): Promise<string> {
  try {
    await ServerStudioPage({
      params: Promise.resolve({ serverId: id }),
      searchParams: Promise.resolve(query),
    });
  } catch (error) {
    const digest = (error as { digest?: string }).digest ?? "";
    if (digest.startsWith("NEXT_REDIRECT")) return digest.split(";")[2] ?? "";
    if (digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;404")) return "404";
    throw error;
  }
  throw new Error("the page did not redirect");
}

test("the bare Studio address lands on the Map", async () => {
  expect(await destination(serverId, {})).toBe(`/workspace/servers/${serverId}/studio/map`);
});

test("it keeps recognized context and drops the rest", async () => {
  expect(await destination(serverId, { world: "world_nether", focus: "spawn", junk: "x" })).toBe(
    `/workspace/servers/${serverId}/studio/map?world=world_nether&focus=spawn`,
  );
});

test("a flow's worldKey becomes the Map's world", async () => {
  expect(await destination(serverId, { worldKey: "world_nether" })).toBe(
    `/workspace/servers/${serverId}/studio/map?world=world_nether`,
  );
});

test("an invalid server identity is not found", async () => {
  expect(await destination("server-1", {})).toBe("404");
});
