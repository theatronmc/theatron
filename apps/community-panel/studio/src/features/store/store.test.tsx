import { afterAll, afterEach, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { parseHTML } from "linkedom";
import type {
  CheckoutSessionResponse,
  Order,
  ProductKind,
  StoreInstallResult,
  StoreLibrary,
  StoreLinkView,
  StoreProduct,
  StoreProductPage,
  StoreStatus,
  StoreUnlinkResult,
} from "@apeyron-engineering/store-contract";

const { document, window } = parseHTML("<!doctype html><html><body></body></html>");
/** This tab's session storage, which linkedom lacks. */
const tabStorage = new Map<string, string>();
const sessionStorage = {
  get length() {
    return tabStorage.size;
  },
  key: (index: number) => [...tabStorage.keys()][index] ?? null,
  getItem: (key: string) => tabStorage.get(key) ?? null,
  setItem: (key: string, value: string) => void tabStorage.set(key, value),
  removeItem: (key: string) => void tabStorage.delete(key),
};
/** Where the page sent the browser. */
const assigned: string[] = [];
Object.defineProperty(window, "location", { configurable: true, value: { assign: (to: string) => assigned.push(to) } });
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
  sessionStorage,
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
/** The engine's checkout answers: opening one, and the session's order (or the store's refusal). */
let checkoutReply: CheckoutSessionResponse | { status: number; code: string } | undefined;
let orderReply: Order | { status: number; code: string } | undefined;
/** The engine's library, and what installing answers (or a failure's status). */
let library: StoreLibrary = { reachable: true, products: [] };
let installReply: StoreInstallResult | { status: number; code: string } | undefined;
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
  if (route.startsWith("/api/tenants/store/checkout")) {
    if (init?.body) sent[`${method} ${route}`] = JSON.parse(String(init.body));
    const reply = method === "POST" ? checkoutReply : orderReply;
    if (!reply || "code" in reply) {
      const { status, code } = reply ?? { status: 503, code: "STORE_UNAVAILABLE" };
      throw new ApiError(status, code, { statusCode: status, error: { code, message: code } });
    }
    return reply as T;
  }
  if (route === "/api/tenants/store/installs") {
    if (method === "GET") return library as T;
    if (!installReply || "code" in installReply) {
      const { status, code } = installReply ?? { status: 503, code: "STORE_UNAVAILABLE" };
      throw new ApiError(status, code, { statusCode: status, error: { code, message: code } });
    }
    library = installReply.library;
    return installReply as T;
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
const { StoreBuy, StoreCheckoutReturn, StoreConnection, StoreScreen, useStoreNavItem } = await import("./public");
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
  tabStorage.clear();
  assigned.length = 0;
  checkoutReply = undefined;
  orderReply = undefined;
  library = { reachable: true, products: [] };
  installReply = undefined;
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

test("after signing in on the way back, the code kept in the tab finishes the link once and is then gone", async () => {
  linkState = { state: "pending", approveUrl: "https://store.example.test/connect?link=l1", expiresAt: "2026-01-01T00:10:00.000Z" };
  linkReplies = { [`POST ${LINK}/complete`]: { state: "linked", workspace: { id: "w", name: "Synthetic Studio" }, linkedAt: "2026-01-01T00:01:00.000Z" } };
  // What the return page kept; sign-in brought back only the link's id.
  tabStorage.set("theatron.store.link-code.l1", "c1");
  tabStorage.set("theatron.store.link-code.old", "stale");
  search = "link=l1";
  const host = await mount(<StoreConnection storeName="Theatron" />);
  await until(() => expect(host.textContent).toContain("Connected to Synthetic Studio"));
  expect(sent).toEqual({ [`POST ${LINK}/complete`]: { linkId: "l1", code: "c1" } });
  expect(requested).not.toContain(`POST ${LINK}/check`);
  expect(replaced).toEqual(["/workspace/store"]);
  // Read once, and nothing is kept once the link is final.
  expect([...tabStorage.keys()]).toEqual([]);
});

test("a link the store approved whose code was lost says so and starts again in one click", async () => {
  const approveUrl = "https://store.example.test/connect?link=l1";
  const fresh = "https://store.example.test/connect?link=l2";
  linkState = { state: "pending", approveUrl, expiresAt: "2026-01-01T00:10:00.000Z" };
  linkReplies = {
    [`POST ${LINK}/check`]: { state: "pending", approveUrl, expiresAt: "2026-01-01T00:10:00.000Z", approved: true },
    [`DELETE ${LINK}`]: { revokedAtStore: true },
    [`POST ${LINK}`]: { state: "pending", approveUrl: fresh, expiresAt: "2026-01-01T00:20:00.000Z" },
  };
  search = "link=l1";
  const host = await mount(<StoreConnection storeName="Theatron" />);
  await until(() =>
    expect(host.querySelector("[role=status]")?.textContent).toBe(
      "Theatron approved this connection, but the code it sent back didn't reach this page (signing in on the way loses it). Start again to finish connecting.",
    ),
  );
  expect(requested.filter((call) => call.startsWith("POST"))).toEqual([`POST ${LINK}/check`]);
  expect(buttons(host)).toEqual(["Cancel", "Start again"]);
  const restart = [...host.querySelectorAll("button")].find((node) => node.textContent?.includes("Start again"))!;
  await act(async () => restart.dispatchEvent(new window.Event("click", { bubbles: true })));
  await until(() => expect(assigned).toEqual([fresh]));
  expect(requested.filter((call) => !call.startsWith("/")).slice(1)).toEqual([`DELETE ${LINK}`, `POST ${LINK}`]);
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

const sword = product({
  id: "sword-1",
  title: "Sword",
  kind: "item",
  prices: [{ id: "price-sword", currency: "EUR", unitAmount: 499, listAmount: 499, promotion: null, kind: "one_time", interval: null }],
});
const linkedState: StoreLinkView = { state: "linked", workspace: { id: "w", name: "Synthetic Studio" }, linkedAt: "2026-01-01T00:01:00.000Z" };
const click = async (host: Element, label: string) => {
  const button = [...host.querySelectorAll("button")].find((node) => node.textContent?.includes(label));
  if (!button) throw new Error(`No ${label} button`);
  await act(async () => button.dispatchEvent(new window.Event("click", { bubbles: true })));
};

test("Buy is for a product's details only: a card offers nothing to buy", async () => {
  engine = { status: { enabled: true, name: "Theatron" }, kinds: ["item"], products: [sword] };
  const host = await mount(
    <StoreScreen detailsAction={(item, store) => <button type="button">Buy {item.title} from {store.name}</button>} />,
  );
  await until(() => expect(card(host, "Sword")).not.toBeNull());
  // The details dialog (Radix) does not open under linkedom; the Playwright pictures show it there.
  expect(card(host, "Sword")!.textContent).not.toContain("Buy");
});

test("an administrator of a linked workspace buys: refs, the shelf's price and a quantity go out, the store's page comes back", async () => {
  linkState = linkedState;
  checkoutReply = { sessionId: "cs_1", checkoutUrl: "https://store.example.test/checkout/cs_1", expiresAt: "2026-01-01T00:30:00.000Z" };
  const host = await mount(<StoreBuy product={sword} storeName="Theatron" />);
  await until(() => expect(buttons(host)).toEqual(["Buy"]));
  expect(host.textContent).toContain("You'll pay on Theatron's own page.");
  await click(host, "Buy");
  await until(() => expect(assigned).toEqual(["https://store.example.test/checkout/cs_1"]));
  expect(sent).toEqual({
    [`POST /api/tenants/store/checkout`]: { lines: [{ ref: { type: "item", id: "sword-1" }, priceId: "price-sword", quantity: 1 }] },
  });
});

test("a product the store stopped selling says so, and nothing is bought", async () => {
  linkState = linkedState;
  checkoutReply = { status: 422, code: "PRODUCT_NOT_SELLABLE" };
  const host = await mount(<StoreBuy product={sword} storeName="Theatron" />);
  await until(() => expect(buttons(host)).toEqual(["Buy"]));
  await click(host, "Buy");
  await until(() => expect(host.querySelector("[role=alert]")?.textContent).toBe("This product is no longer on sale."));
  expect(assigned).toEqual([]);
});

test("an unlinked workspace is offered Connect instead of Buy; a member is told an administrator connects", async () => {
  linkReplies = { [`POST ${LINK}`]: { state: "pending", approveUrl: "https://store.example.test/connect?link=l1", expiresAt: "2026-01-01T00:10:00.000Z" } };
  const host = await mount(<StoreBuy product={sword} storeName="Theatron" />);
  await until(() => expect(buttons(host)).toEqual(["Connect to Theatron"]));
  expect(host.textContent).toContain("Connect this workspace to Theatron to buy.");
  await click(host, "Connect to Theatron");
  await until(() => expect(assigned).toEqual(["https://store.example.test/connect?link=l1"]));
  expect(requested).not.toContain("POST /api/tenants/store/checkout");
  await unmount?.();
  admin = false;
  const member = await mount(<StoreBuy product={sword} storeName="Theatron" />);
  await until(() => expect(member.textContent).toBe("An administrator can connect this workspace to Theatron to buy."));
  expect(buttons(member)).toEqual([]);
});

test("a member of a linked workspace sees that only administrators buy; an owned product offers nothing", async () => {
  linkState = linkedState;
  admin = false;
  const host = await mount(<StoreBuy product={sword} storeName="Theatron" />);
  await until(() => expect(host.textContent).toBe("Only administrators can buy for this workspace."));
  await unmount?.();
  admin = true;
  const owned = await mount(<StoreBuy product={{ ...sword, owned: true }} storeName="Theatron" />);
  await until(() => expect(requested).toContain("/api/tenants/store/installs"));
  expect(owned.textContent).toBe("");
});

function order(state: Order["state"]): Order {
  const settled = state === "paid" || state === "refunded";
  return {
    id: "cs_1",
    sessionId: "cs_1",
    state,
    lines: [{ ref: { type: "item", id: "sword-1" }, quantity: 1, title: "Sword" }],
    total: settled ? { currency: "EUR", unitAmount: 499 } : null,
    waiverVersion: settled ? "3" : null,
    waiverAcceptedAt: settled ? "2026-01-01T00:02:00.000Z" : null,
    createdAt: "2026-01-01T00:01:00.000Z",
    updatedAt: "2026-01-01T00:02:00.000Z",
  };
}

test("back from the store's checkout, the purchase shows as the store reports it: pending, paid, failed", async () => {
  engine = { status: { enabled: true, name: "Theatron" }, kinds: [], products: [] };
  search = "session=cs_1";
  for (const [state, text] of [
    ["pending", "Waiting for Theatron to confirm the payment"],
    ["paid", "Purchase complete"],
    ["failed", "The payment didn't go through"],
  ] as const) {
    orderReply = order(state);
    const host = await mount(<StoreCheckoutReturn />);
    await until(() => expect(host.querySelector(`[data-testid=checkout-${state}]`)?.textContent).toContain(text));
    if (state !== "failed") expect(host.textContent).toContain("Sword");
    expect(requested).toContain("/api/tenants/store/checkout/cs_1");
    await unmount?.();
  }
});

test("an expired checkout says nothing was bought; an address without a session asks the engine nothing", async () => {
  engine = { status: { enabled: true, name: "Theatron" }, kinds: [], products: [] };
  search = "session=cs_1";
  orderReply = { status: 410, code: "CHECKOUT_EXPIRED" };
  const host = await mount(<StoreCheckoutReturn />);
  await until(() => expect(host.textContent).toContain("This checkout expired"));
  await unmount?.();
  requested.length = 0;
  search = "session=..%2Flink";
  const bad = await mount(<StoreCheckoutReturn />);
  await until(() => expect(bad.textContent).toContain("We can't find this purchase"));
  expect(requested.filter((call) => call.includes("checkout"))).toEqual([]);
});

const installed = (at = "2026-01-01T00:03:00.000Z"): StoreLibrary["products"][number] => ({
  productId: "sword-1",
  state: "installed",
  installedVersion: 1,
  latestVersion: 1,
  refunded: false,
  at,
});

test("an owned item shows Installed once it is in the workspace; Buy is not offered again", async () => {
  linkState = linkedState;
  library = { reachable: true, products: [installed()] };
  const host = await mount(<StoreBuy product={{ ...sword, owned: true }} storeName="Theatron" />);
  await until(() => expect(host.querySelector("[data-testid=store-installed]")?.textContent).toContain("Installed"));
  expect(host.textContent).toContain("keeps working offline");
  expect(buttons(host)).toEqual([]);
  expect(requested).not.toContain("POST /api/tenants/store/installs");
});

test("an administrator installs an owned item; the engine's answer replaces the library", async () => {
  library = { reachable: true, products: [{ ...installed(), state: "available", installedVersion: null, at: undefined }] };
  installReply = { outcomes: [{ productId: "sword-1", version: 1, state: "installed" }], library: { reachable: true, products: [installed()] } };
  const host = await mount(<StoreBuy product={{ ...sword, owned: true }} storeName="Theatron" />);
  await until(() => expect(buttons(host)).toEqual(["Install"]));
  expect(host.textContent).toContain("Downloaded from Theatron and checked before it's installed.");
  await click(host, "Install");
  await until(() => expect(host.querySelector("[data-testid=store-installed]")).not.toBeNull());
  expect(requested.filter((call) => call === "POST /api/tenants/store/installs")).toHaveLength(1);
});

test("a failed install says why and offers Try again; a member sees why, and that an administrator installs", async () => {
  library = {
    reachable: true,
    products: [{ ...installed(), state: "failed", installedVersion: null, failure: "signature-invalid" }],
  };
  const host = await mount(<StoreBuy product={{ ...sword, owned: true }} storeName="Theatron" />);
  await until(() => expect(buttons(host)).toEqual(["Try again"]));
  expect(host.querySelector("[data-testid=store-install-failed]")?.textContent).toContain("Install failed");
  expect(host.querySelector("[role=alert]")?.textContent).toBe(
    "Nothing was installed: the download from Theatron didn't pass verification. Try again; if it keeps failing, contact Theatron.",
  );
  // The engine refuses the retry: the request's own failure is said instead.
  await click(host, "Try again");
  await until(() => expect(host.querySelector("[role=alert]")?.textContent).toBe("Couldn't install right now. Try again in a moment."));
  await unmount?.();
  admin = false;
  requested.length = 0;
  library = { reachable: true, products: [{ ...installed(), state: "failed", installedVersion: null, failure: "too-large" }] };
  const member = await mount(<StoreBuy product={{ ...sword, owned: true }} storeName="Theatron" />);
  await until(() => expect(member.textContent).toContain("An administrator installs what this workspace buys."));
  expect(member.textContent).toContain("larger than this engine accepts");
  expect(buttons(member)).toEqual([]);
});

test("every install failure has a sentence, in English and Italian", async () => {
  const { STORE_INSTALL_FAILURES } = await import("@apeyron-engineering/store-contract");
  const { installFailureCopy } = await import("./components/store-install");
  const it = (await import("./messages/it.json")).default;
  for (const failure of STORE_INSTALL_FAILURES) {
    const copy = installFailureCopy(failure);
    expect(en.Store.install.failures[copy]).toBeString();
    expect(it.Store.install.failures[copy]).toBeString();
  }
  expect(Object.keys(it.Store.install).sort()).toEqual(Object.keys(en.Store.install).sort());
  expect(Object.keys(it.Store.install.failures).sort()).toEqual(Object.keys(en.Store.install.failures).sort());
});

test("back from a paid purchase, an administrator's return installs it once and says so", async () => {
  engine = { status: { enabled: true, name: "Theatron" }, kinds: [], products: [] };
  search = "session=cs_1";
  orderReply = order("paid");
  installReply = { outcomes: [{ productId: "sword-1", version: 1, state: "installed" }], library: { reachable: true, products: [installed()] } };
  const host = await mount(<StoreCheckoutReturn />);
  await until(() => expect(host.querySelector("[data-testid=purchase-installed]")?.textContent).toContain("Installed in this workspace."));
  expect(requested.filter((call) => call === "POST /api/tenants/store/installs")).toHaveLength(1);
});

test("a purchase that fails verification says nothing was installed; one the store still prepares offers Try again", async () => {
  engine = { status: { enabled: true, name: "Theatron" }, kinds: [], products: [] };
  search = "session=cs_1";
  orderReply = order("paid");
  installReply = {
    outcomes: [{ productId: "sword-1", version: 1, state: "failed", failure: "digest-mismatch" }],
    library: { reachable: true, products: [] },
  };
  const host = await mount(<StoreCheckoutReturn />);
  await until(() => expect(host.querySelector("[data-testid=purchase-install-failed]")?.textContent).toContain("didn't pass verification"));
  await unmount?.();
  installReply = { outcomes: [], library: { reachable: true, products: [] } };
  const waiting = await mount(<StoreCheckoutReturn />);
  await until(() => expect(waiting.querySelector("[data-testid=purchase-install-not-ready]")?.textContent).toContain("still preparing"));
  expect(buttons(waiting)).toContain("Try again");
});

test("a member's return from a paid purchase installs nothing and says an administrator does", async () => {
  engine = { status: { enabled: true, name: "Theatron" }, kinds: [], products: [] };
  search = "session=cs_1";
  orderReply = order("paid");
  admin = false;
  const host = await mount(<StoreCheckoutReturn />);
  await until(() => expect(host.textContent).toContain("An administrator installs what this workspace buys."));
  expect(requested).not.toContain("POST /api/tenants/store/installs");
});

test("a bundle bought and already installed reads as installed, not as still being prepared", async () => {
  engine = { status: { enabled: true, name: "Theatron" }, kinds: [], products: [] };
  search = "session=cs_1";
  orderReply = { ...order("paid"), lines: [{ ref: { type: "bundle", id: "pack-1" }, quantity: 1, title: "Pack" }] };
  // Everything was installed by an earlier sync: this one installs nothing.
  installReply = {
    outcomes: [],
    library: { reachable: true, products: [{ ...installed(), bundleIds: ["pack-1"] }, { ...installed(), productId: "shield-1", bundleIds: ["pack-1"] }] },
  };
  const host = await mount(<StoreCheckoutReturn />);
  await until(() => expect(host.querySelector("[data-testid=purchase-installed]")).not.toBeNull());
  await unmount?.();
  // One of the bundle's items is not installed yet: not done.
  installReply = {
    outcomes: [],
    library: {
      reachable: true,
      products: [
        { ...installed(), bundleIds: ["pack-1"] },
        { ...installed(), productId: "shield-1", state: "available", installedVersion: null, bundleIds: ["pack-1"] },
      ],
    },
  };
  const partial = await mount(<StoreCheckoutReturn />);
  await until(() => expect(partial.querySelector("[data-testid=purchase-install-not-ready]")).not.toBeNull());
});
