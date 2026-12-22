import { afterAll, afterEach, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { parseHTML } from "linkedom";
import type {
  ProductKind,
  StoreLinkView,
  StoreProduct,
  StoreProductPage,
  StoreStatus,
  StoreUnlinkResult,
} from "@apeyron-engineering/store-contract";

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
let engine: { status: StoreStatus; products: StoreProduct[]; kinds: ProductKind[]; failure?: { status: number; code: string }; storeName?: string };
const requested: string[] = [];
/** The bodies of the link's writes, by call. */
const sent: Record<string, unknown> = {};

const realClient = { ...(await import("@/lib/api-client")) };
const { ApiError } = await import("@/lib/api-transport");
let stubbing = true;
mock.module("@/lib/api-client", () => ({
  ...realClient,
  useApi: () => (stubbing ? stubApi : realClient.useApi()),
}));
/** The engine's link answers, per test: what a read returns, and each write's next state. */
let linkState: StoreLinkView = { state: "unlinked" };
let linkReplies: Partial<Record<string, StoreLinkView | StoreUnlinkResult>> = {};
let admin = true;
let search = "";
const replaced: string[] = [];
mock.module("@/components/auth/authorization", () => ({ useAuthorization: () => ({ isWorkspaceAdmin: admin }) }));
mock.module("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => "/workspace/store",
  useRouter: () => ({ replace: (to: string) => replaced.push(to) }),
}));

const stubApi = realClient.withVerbs(async <T,>(path: string, init?: RequestInit) => {
  const method = init?.method ?? "GET";
  requested.push(method === "GET" ? path : `${method} ${path}`);
  const route = path.split("?")[0];
  if (route.startsWith("/api/tenants/store/link")) {
    if (method === "GET") return linkState as T;
    if (init?.body) sent[`${method} ${route}`] = JSON.parse(String(init.body));
    const reply = linkReplies[`${method} ${route}`];
    if (!reply) throw new ApiError(503, "down", { statusCode: 503, error: { code: "STORE_UNAVAILABLE", message: "down" } });
    return reply as T;
  }
  if (route === "/api/tenants/store/status") return engine.status as T;
  if (engine.failure && route !== "/api/tenants/store/status") {
    const { status, code } = engine.failure;
    throw new ApiError(status, "The store failed", { statusCode: status, error: { code, message: "The store failed" } });
  }
  if (route === "/api/tenants/store/kinds") return engine.kinds as T;
  if (route === "/api/tenants/store/products") {
    return { items: engine.products, total: engine.products.length, ...(engine.storeName && { store: { name: engine.storeName } }) } satisfies StoreProductPage as T;
  }
  throw new Error(`Unexpected request ${path}`);
});

const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { NextIntlClientProvider } = await import("next-intl");
const { createRoot } = await import("react-dom/client");
const { WorkspaceScopeContext } = await import("@/lib/workspace-scope");
type WorkspaceScope = import("@/lib/workspace-scope").WorkspaceScopeValue;
const { StoreConnection, StoreScreen, useStoreNavItem } = await import("./public");
// The shared dialogs' own copy too, which Disconnect's confirmation renders: the test supplies
// it itself instead of reading the app's catalog.
const en = {
  ...(await import("./messages/en.json")).default,
  SharedDialog: { close: "Close" },
  UiConfirmDialog: { confirm: "Confirm", cancel: "Cancel", pleaseWait: "Please wait…", consequences: "What will be lost" },
};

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
  replaced.length = 0;
  for (const key of Object.keys(sent)) delete sent[key];
  linkState = { state: "unlinked" };
  linkReplies = {};
  admin = true;
  search = "";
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

test("a store that names itself is shown by that name, not its address", async () => {
  engine = {
    status: { enabled: true, name: "127.0.0.1:3495" },
    kinds: ["extension"],
    products: [product({ id: "one", title: "Weather" })],
    storeName: "Theatron",
  };
  const host = await mount(<StoreScreen />);

  await until(() => expect(host.textContent).toContain("Content for your servers from Theatron."));
  expect(host.textContent).not.toContain("127.0.0.1:3495");
});

test("a store the engine cannot reach is named, the shelf offers a retry, and nothing else is blocked", async () => {
  engine = {
    status: { enabled: true, name: "store.example.test" },
    kinds: [],
    products: [],
    failure: { status: 503, code: "STORE_UNAVAILABLE" },
  };
  const host = await mount(<StoreScreen aside={<span>Cart</span>} />);

  await until(() => expect(host.textContent).toContain("Couldn't load the store"));
  expect(host.textContent).toContain("Couldn't reach store.example.test. The rest of Studio keeps working.");
  expect(host.textContent).toContain("Try again");
  expect(host.querySelector("article")).toBeNull();

  engine = { ...engine, failure: undefined, products: [product({ id: "one", title: "Weather" })], kinds: ["extension"] };
  const retry = [...host.querySelectorAll("button")].find((button) => button.textContent === "Try again")!;
  await act(async () => retry.dispatchEvent(new window.Event("click", { bubbles: true })));
  await until(() => expect(card(host, "Weather")).not.toBeNull());
});

test("a store that answers in a way Studio cannot read says so, and an unrelated failure adds no store sentence", async () => {
  engine = {
    status: { enabled: true, name: "store.example.test" },
    kinds: [],
    products: [],
    failure: { status: 502, code: "STORE_INCOMPATIBLE" },
  };
  const host = await mount(<StoreScreen />);
  await until(() => expect(host.textContent).toContain("store.example.test answered in a way this version of Studio can't read."));
  await unmount?.();

  engine = { ...engine, failure: { status: 429, code: "RATE_LIMITED" } };
  const limited = await mount(<StoreScreen />);
  await until(() => expect(limited.textContent).toContain("store.example.test is getting too many requests from this engine."));
  await unmount?.();

  engine = { ...engine, failure: { status: 502, code: "STORE_REQUEST_INVALID" } };
  const invalid = await mount(<StoreScreen />);
  await until(() => expect(invalid.textContent).toContain("store.example.test didn't accept this request."));
  await unmount?.();

  engine = { ...engine, failure: { status: 500, code: "OTHER" } };
  const other = await mount(<StoreScreen />);
  await until(() => expect(other.textContent).toContain("Couldn't load the store"));
  expect(other.textContent).not.toContain("keeps working");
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

const LINK = "/api/tenants/store/link";
const buttons = (host: Element) => [...host.querySelectorAll("button, a")].map((node) => node.textContent?.trim());

test("an administrator sees Connect; a member of an unlinked workspace sees nothing to press", async () => {
  linkReplies = { [`POST ${LINK}`]: { state: "pending", approveUrl: "https://store.example.test/connect?link=l1", expiresAt: "2026-01-01T00:10:00.000Z" } };
  const host = await mount(<StoreConnection storeName="Theatron" />);
  await until(() => expect(buttons(host)).toEqual(["Connect to Theatron"]));
  await unmount?.();
  admin = false;
  const memberHost = await mount(<StoreConnection storeName="Theatron" />);
  await until(() => expect(requested).toContain(LINK));
  expect(buttons(memberHost)).toEqual([]);
});

test("a pending link waits for approval, can be continued, checked or cancelled, and sends no address", async () => {
  linkState = { state: "pending", approveUrl: "https://store.example.test/connect?link=l1", expiresAt: "2026-01-01T00:10:00.000Z" };
  const host = await mount(<StoreConnection storeName="Theatron" />);
  await until(() => expect(host.textContent).toContain("Waiting for approval in Theatron"));
  expect(buttons(host)).toEqual(["Cancel", "Check again", "Continue in Theatron"]);
  expect(host.querySelector("a")?.getAttribute("href")).toBe("https://store.example.test/connect?link=l1");
});

test("back from the store with a code, the link is finished once with only the link and code, and the query dropped", async () => {
  linkState = { state: "pending", approveUrl: "https://store.example.test/connect?link=l1", expiresAt: "2026-01-01T00:10:00.000Z" };
  linkReplies = { [`POST ${LINK}/complete`]: { state: "linked", workspace: { id: "w", name: "Synthetic Studio" }, linkedAt: "2026-01-01T00:01:00.000Z" } };
  search = "link=l1&code=c1&returnUrl=https%3A%2F%2Fevil.example.test";
  const host = await mount(<StoreConnection storeName="Theatron" />);
  await until(() => expect(host.textContent).toContain("Connected to Synthetic Studio"));
  expect(requested.filter((call) => call.startsWith("POST"))).toEqual([`POST ${LINK}/complete`]);
  expect(sent).toEqual({ [`POST ${LINK}/complete`]: { linkId: "l1", code: "c1" } });
  expect(replaced).toEqual(["/workspace/store"]);
  expect(buttons(host)).toEqual(["Disconnect"]);
});

test("back from the store, the link and code leave the address even when nothing is finished", async () => {
  admin = false;
  linkState = { state: "pending", approveUrl: "https://store.example.test/connect?link=l1", expiresAt: "2026-01-01T00:10:00.000Z" };
  search = "link=l1&code=c1";
  const host = await mount(<StoreConnection storeName="Theatron" />);
  await until(() => expect(host.textContent).toContain("Waiting for approval in Theatron"));
  expect(replaced).toEqual(["/workspace/store"]);
  await unmount?.();
  admin = true;
  replaced.length = 0;
  linkState = { state: "unlinked" };
  const unlinked = await mount(<StoreConnection storeName="Theatron" />);
  await until(() => expect(unlinked.textContent).toContain("Connect to Theatron"));
  expect(replaced).toEqual(["/workspace/store"]);
  expect(requested.filter((call) => call.startsWith("POST"))).toEqual([]);
});

test("back from the store without a code (declined), the link is only checked; Check again checks too", async () => {
  linkState = { state: "pending", approveUrl: "https://store.example.test/connect?link=l1", expiresAt: "2026-01-01T00:10:00.000Z" };
  linkReplies = { [`POST ${LINK}/check`]: { state: "unlinked", ended: "declined" } };
  search = "link=l1";
  const host = await mount(<StoreConnection storeName="Theatron" />);
  await until(() => expect(host.textContent).toContain("The connection was declined in Theatron."));
  expect(requested.filter((call) => call.startsWith("POST"))).toEqual([`POST ${LINK}/check`]);
  await unmount?.();
  search = "";
  requested.length = 0;
  linkReplies = { [`POST ${LINK}/check`]: linkState };
  const again = await mount(<StoreConnection storeName="Theatron" />);
  await until(() => expect(buttons(again)).toContain("Check again"));
  const button = [...again.querySelectorAll("button")].find((node) => node.textContent?.includes("Check again"))!;
  await act(async () => button.dispatchEvent(new window.Event("click", { bubbles: true })));
  await until(() => expect(requested).toContain(`POST ${LINK}/check`));
  expect(requested).not.toContain(`POST ${LINK}/complete`);
});

test("a linked workspace shows its store workspace; a member cannot disconnect", async () => {
  linkState = { state: "linked", workspace: { id: "w", name: "Synthetic Studio" }, linkedAt: "2026-01-01T00:01:00.000Z" };
  admin = false;
  const host = await mount(<StoreConnection storeName="Theatron" />);
  await until(() => expect(host.textContent).toContain("Connected to Synthetic Studio"));
  expect(buttons(host)).toEqual([]);
});

test("an attempt that ended says how, and a store that cannot be reached is named", async () => {
  linkState = { state: "unlinked", ended: "declined" };
  const host = await mount(<StoreConnection storeName="Theatron" />);
  await until(() => expect(host.textContent).toContain("The connection was declined in Theatron."));
  const connect = [...host.querySelectorAll("button")].find((node) => node.textContent?.includes("Connect"))!;
  await act(async () => connect.dispatchEvent(new window.Event("click", { bubbles: true })));
  await until(() => expect(host.querySelector("[role=alert]")?.textContent).toBe("Couldn't reach Theatron. Try again in a moment."));
});

test("the link is unavailable on an engine whose store does not link, and nothing shows", async () => {
  linkState = { state: "unavailable" };
  const host = await mount(<StoreConnection storeName="Theatron" />);
  await until(() => expect(requested).toContain(LINK));
  expect(host.textContent).toBe("");
});
