import { afterAll, afterEach, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { parseHTML } from "linkedom";
import type { ProductKind, StoreProduct, StoreProductPage, StoreStatus } from "@apeyron-engineering/store-contract";

const { document, window } = parseHTML("<!doctype html><html><body></body></html>");
const globals: Record<string, unknown> = {
  window,
  document,
  navigator: window.navigator,
  HTMLElement: window.HTMLElement,
  HTMLFormElement: window.HTMLFormElement,
  HTMLInputElement: window.HTMLInputElement,
  Node: window.Node,
  Event: window.Event,
  MouseEvent: window.MouseEvent,
  // linkedom has neither as a constructor; Radix only needs them to exist.
  DocumentFragment: class {
    constructor() {
      return document.createDocumentFragment();
    }
  },
  MutationObserver: class {
    observe() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  },
  getComputedStyle: () => ({ animationName: "none", display: "block" }),
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals)) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}

/** What the stubbed engine answers, per test. */
let engine: { status: StoreStatus; products: StoreProduct[]; kinds: ProductKind[] };
const requested: string[] = [];

const realClient = { ...(await import("@/lib/api-client")) };
let stubbing = true;
mock.module("@/lib/api-client", () => ({
  ...realClient,
  useApi: () => (stubbing ? stubApi : realClient.useApi()),
}));
const stubApi = realClient.withVerbs(async <T,>(path: string) => {
  requested.push(path);
  const route = path.split("?")[0];
  if (route === "/api/tenants/store/status") return engine.status as T;
  if (route === "/api/tenants/store/kinds") return engine.kinds as T;
  if (route === "/api/tenants/store/products") {
    return { items: engine.products, total: engine.products.length } satisfies StoreProductPage as T;
  }
  throw new Error(`Unexpected request ${path}`);
});

const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { NextIntlClientProvider } = await import("next-intl");
const { createRoot } = await import("react-dom/client");
const { WorkspaceScopeContext } = await import("@/lib/workspace-scope");
type WorkspaceScope = import("@/lib/workspace-scope").WorkspaceScopeValue;
const { StoreScreen, useStoreNavItem } = await import("./public");
const en = (await import("./messages/en.json")).default;

afterAll(() => {
  stubbing = false;
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete (globalThis as Record<string, unknown>)[key];
  }
});

let unmount: (() => Promise<void>) | undefined;
afterEach(async () => {
  await unmount?.();
  unmount = undefined;
  requested.length = 0;
});

const scope: WorkspaceScope = {
  mode: "membership",
  tenantId: "workspace-1",
  tenant: null,
  isSupportMode: false,
  enterSupportMode() {},
  exitSupportMode() {},
  terminateSupportMode() {},
};

async function mount(element: ReactNode, workspace = scope) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host as unknown as Element);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
          <WorkspaceScopeContext.Provider value={workspace}>{element}</WorkspaceScopeContext.Provider>
        </NextIntlClientProvider>
      </QueryClientProvider>,
    ),
  );
  unmount = async () => {
    await act(async () => root.unmount());
    host.remove();
  };
  return host;
}

/** Lets the stubbed engine answer and React render, until `check` holds. */
async function until(check: () => void) {
  for (let attempt = 0; ; attempt++) {
    try {
      return check();
    } catch (error) {
      if (attempt > 40) throw error;
      await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    }
  }
}

function product(overrides: Partial<StoreProduct> & Pick<StoreProduct, "id" | "title">): StoreProduct {
  return {
    kind: "extension",
    subkind: null,
    slug: overrides.id,
    description: null,
    media: {},
    coverUrl: null,
    rank: null,
    refundPolicy: "withdrawal",
    version: 1,
    payload: null,
    requirements: [],
    prices: [],
    owned: false,
    components: [],
    skin: null,
    skins: null,
    item: null,
    items: null,
    ...overrides,
  };
}

const card = (host: Element, title: string) => host.querySelector(`article[aria-label="${title}"]`);

test("the shelf shows the store's products with their prices and marks what the workspace owns", async () => {
  engine = {
    status: { enabled: true, name: "Theatron" },
    kinds: ["extension"],
    products: [
      product({
        id: "on-sale",
        title: "Weather",
        prices: [{
          id: "price-1",
          currency: "EUR",
          unitAmount: 399,
          listAmount: 499,
          promotion: null,
          kind: "one_time",
          interval: null,
        }],
      }),
      product({ id: "bought", title: "Dialogues", owned: true }),
    ],
  };
  const host = await mount(<StoreScreen />);

  await until(() => expect(card(host, "Weather")).not.toBeNull());
  expect(host.textContent).toContain("Content for your servers from Theatron.");
  expect(host.textContent).toContain("2 products");
  const weather = card(host, "Weather")!;
  expect(weather.textContent).toContain("€3.99");
  expect(weather.querySelector("s")?.textContent).toBe("€4.99");
  expect(weather.textContent).not.toContain("Owned");
  expect(card(host, "Dialogues")!.textContent).toContain("Owned");
  expect(requested).toContain("/api/tenants/store/products?sort=featured&limit=24&offset=0");
});

test("Core passes no action, so a card offers nothing to buy; a distribution's action lands on every card", async () => {
  engine = {
    status: { enabled: true, name: "Theatron" },
    kinds: ["extension"],
    products: [product({ id: "one", title: "Weather" })],
  };
  const host = await mount(<StoreScreen action={(item) => <button type="button">Buy {item.title}</button>} aside={<span>Cart</span>} />);

  await until(() => expect(card(host, "Weather")?.textContent).toContain("Buy Weather"));
  expect(host.textContent).toContain("Cart");
});

test("an empty search result says so and offers no clearing when nothing was filtered", async () => {
  engine = { status: { enabled: true, name: "Theatron" }, kinds: ["extension"], products: [] };
  const host = await mount(<StoreScreen />);

  await until(() => expect(host.textContent).toContain("No products found"));
  expect(host.textContent).toContain("New content is coming soon.");
  expect(host.querySelector("article")).toBeNull();
});

test("a store with nothing on sale says it is empty", async () => {
  engine = { status: { enabled: true, name: "Theatron" }, kinds: [], products: [] };
  const host = await mount(<StoreScreen />);

  await until(() => expect(host.textContent).toContain("The store is empty"));
});

test("an engine without a store says so and asks for no shelf", async () => {
  engine = { status: { enabled: false }, kinds: [], products: [] };
  const host = await mount(<StoreScreen aside={<span>Cart</span>} />);

  await until(() => expect(host.textContent).toContain("This engine has no store"));
  expect(host.textContent).not.toContain("Cart");
  expect(requested).toEqual(["/api/tenants/store/status"]);
});

test("with no workspace selected, the store says so and asks the engine nothing", async () => {
  engine = { status: { enabled: true, name: "Theatron" }, kinds: [], products: [] };
  const host = await mount(<StoreScreen />, { ...scope, tenantId: null });

  await until(() => expect(host.textContent).toContain("Choose a workspace to see its store."));
  expect(requested).toEqual([]);
});

function NavProbe() {
  const item = useStoreNavItem();
  return <p>{item ? `${item.label} at ${item.href}` : "no store entry"}</p>;
}

test("the rail has no Store entry while the store is off", async () => {
  engine = { status: { enabled: false }, kinds: [], products: [] };
  const host = await mount(<NavProbe />);

  await until(() => expect(requested).toEqual(["/api/tenants/store/status"]));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  expect(host.textContent).toBe("no store entry");
});

test("the rail gains a Store entry once the engine reports a store", async () => {
  engine = { status: { enabled: true, name: "Theatron" }, kinds: [], products: [] };
  const host = await mount(<NavProbe />);

  await until(() => expect(host.textContent).toBe("Store at /workspace/store"));
});
