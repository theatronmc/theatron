import { afterAll, expect, test } from "bun:test";
import { act, useEffect } from "react";
import { parseHTML } from "linkedom";

const { document, window } = parseHTML("<!doctype html><html><body></body></html>");
const globals: Record<string, unknown> = {
  window,
  document,
  navigator: window.navigator,
  HTMLElement: window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals)) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
afterAll(() => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete (globalThis as Record<string, unknown>)[key];
  }
});

const { createRoot } = await import("react-dom/client");
const { useLatestCallback } = await import("./use-latest-callback");

test("keeps one identity and calls the callback of the latest render", async () => {
  const seen: string[] = [];
  const identities = new Set<(label: string) => void>();
  let effectRuns = 0;
  function Probe({ prefix, tick }: { prefix: string; tick: number }) {
    const log = useLatestCallback((label: string) => {
      seen.push(`${prefix}:${label}`);
    });
    identities.add(log);
    useEffect(() => {
      effectRuns += 1;
      log(`effect${tick}`);
    }, [tick, log]);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe prefix="a" tick={1} />));
  await act(async () => root.render(<Probe prefix="b" tick={1} />));
  expect(effectRuns).toBe(1);
  await act(async () => root.render(<Probe prefix="c" tick={2} />));
  expect(identities.size).toBe(1);
  expect(seen).toEqual(["a:effect1", "c:effect2"]);
  await act(async () => root.unmount());
});
