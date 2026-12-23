import { afterAll, afterEach, beforeAll, expect, jest, mock, test } from "bun:test";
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
import type { WorkspaceScopeValue as WorkspaceScope } from "@/lib/workspace-scope";
import { compareStrings } from "@/lib/compare-strings";
import { present } from "@/lib/test-support";

const { document, window } = parseHTML("<!doctype html><html><body></body></html>");
const tabStorage = new Map<string, string>();
const sessionStorage = {
  get length() {
    return tabStorage.size;
  },
  key: (index: number) => [...tabStorage.keys()][index] ?? null,
  getItem: (key: string) => tabStorage.get(key) ?? null,
  setItem: (key: string, value: string) => {
    tabStorage.set(key, value);
  },
  removeItem: (key: string) => {
    tabStorage.delete(key);
  },
};
const assigned: string[] = [];
let wide = false;
const widthListeners = new Set<() => void>();
type Observation = { callback: IntersectionObserverCallback; options?: IntersectionObserverInit };
const observations = new Set<Observation>();
class StubIntersectionObserver {
  private readonly observation: Observation;
  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.observation = { callback, options };
  }
  observe() {
    observations.add(this.observation);
  }
  disconnect() {
    observations.delete(this.observation);
  }
}
// linkedom's `window` is a Proxy over `globalThis`, so `location` is a global like the rest.
const globals: Record<string, unknown> = {
  location: { assign: (to: string) => assigned.push(to) },
  window,
  document,
  navigator: window.navigator,
  HTMLElement: window.HTMLElement,
  HTMLFormElement: window.HTMLFormElement,
  HTMLInputElement: window.HTMLInputElement,
  Node: window.Node,
  Event: window.Event,
  MouseEvent: window.MouseEvent,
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
  getComputedStyle: (element?: Element) => ({
    animationName: "none",
    display: "block",
    overflowY: element?.getAttribute?.("data-overflow") ?? "visible",
  }),
  matchMedia: (media: string) => ({
    get matches() {
      return wide && media.includes("min-width");
    },
    addEventListener: (_type: string, listener: () => void) => widthListeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => widthListeners.delete(listener),
  }),
  IntersectionObserver: StubIntersectionObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
  sessionStorage,
};
// Installed when this file's tests start, not when it loads: Bun loads every file before running
// the first, so a load-time install would be seen (and undone) by the files around this one.
const previous = new Map<string, PropertyDescriptor | undefined>();
beforeAll(() => {
  stubbing = true;
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
});

let engine: {
  status: StoreStatus;
  products: StoreProduct[];
  kinds: ProductKind[];
  failure?: { status: number; code: string };
  storeName?: string;
};
const requested: string[] = [];
let shelfReply: ((offset: number) => Promise<void> | void) | undefined;
const sent: Record<string, unknown> = {};

const realClient = { ...(await import("@/lib/api-client")) };
const { ApiError } = await import("@/lib/api-transport");
// On only while this file's tests run: Bun loads every file first, and a module mock is global.
let stubbing = false;
await mock.module("@/lib/api-client", () => ({
  ...realClient,
  useApi: () => (stubbing ? stubApi : realClient.useApi()),
}));
let linkState: StoreLinkView = { state: "unlinked" };
let linkReplies: Partial<Record<string, StoreLinkView | StoreUnlinkResult>> = {};
let checkGate: Promise<void> | null = null;
const never = new Promise<void>(() => {});
let disconnectGate: Promise<void> | null = null;
let checkRefused: string | null = null;
let visibility: "visible" | "hidden" = "visible";
Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
let checkoutReply: CheckoutSessionResponse | { status: number; code: string } | undefined;
let orderReply: Order | { status: number; code: string } | undefined;
let library: StoreLibrary = { reachable: true, products: [] };
let libraryRead: "answer" | "hang" | "fail" = "answer";
let installReply: StoreInstallResult | { status: number; code: string } | undefined;
let updateReply: StoreInstallResult | { status: number; code: string } | "hang" | undefined;
let admin = true;
let search = "";
const replaced: string[] = [];
const realAuthorization = { ...(await import("@/components/auth/authorization")) };
await mock.module("@/components/auth/authorization", () => ({
  ...realAuthorization,
  useAuthorization: () => (stubbing ? { isWorkspaceAdmin: admin } : realAuthorization.useAuthorization()),
}));
const realNavigation = { ...(await import("next/navigation")) };
await mock.module("next/navigation", () => ({
  ...realNavigation,
  useSearchParams: () => (stubbing ? new URLSearchParams(search) : realNavigation.useSearchParams()),
  usePathname: () => (stubbing ? "/workspace/store" : realNavigation.usePathname()),
  useRouter: () => (stubbing ? { replace: (to: string) => replaced.push(to) } : realNavigation.useRouter()),
}));

type Refusal = { status: number; code: string };

function refuse(reply: Refusal | undefined): never {
  const { status, code } = reply ?? { status: 503, code: "STORE_UNAVAILABLE" };
  throw new ApiError(status, code, { statusCode: status, error: { code, message: code } });
}

async function answerLink(method: string, route: string, init?: RequestInit) {
  if (method === "GET") return linkState;
  if (init?.body) sent[`${method} ${route}`] = JSON.parse(String(init.body));
  if (checkGate && route.endsWith("/check")) await checkGate;
  if (disconnectGate && method === "DELETE") await disconnectGate;
  if (checkRefused && route.endsWith("/check"))
    throw new ApiError(429, checkRefused, { statusCode: 429, error: { code: checkRefused, message: checkRefused } });
  const reply = linkReplies[`${method} ${route}`];
  if (!reply)
    throw new ApiError(503, "down", { statusCode: 503, error: { code: "STORE_UNAVAILABLE", message: "down" } });
  return reply;
}

function answerCheckout(method: string, route: string, init?: RequestInit) {
  if (init?.body) sent[`${method} ${route}`] = JSON.parse(String(init.body));
  const reply = method === "POST" ? checkoutReply : orderReply;
  if (!reply || "code" in reply) refuse(reply);
  return reply;
}

function answerUpdate() {
  if (updateReply === "hang") return new Promise(() => {});
  if (!updateReply || "code" in updateReply) refuse(updateReply);
  library = updateReply.library;
  return updateReply;
}

function answerInstalls(method: string) {
  if (method === "GET" && libraryRead === "hang") return new Promise(() => {});
  if (method === "GET" && libraryRead === "fail")
    throw new ApiError(500, "down", { statusCode: 500, error: { code: "INTERNAL", message: "down" } });
  if (method === "GET") return library;
  if (!installReply || "code" in installReply) refuse(installReply);
  library = installReply.library;
  return installReply;
}

async function answerShelf(path: string): Promise<StoreProductPage> {
  const query = new URL(path, "http://engine.example.test").searchParams;
  const offset = Number(query.get("offset"));
  await shelfReply?.(offset);
  return {
    items: engine.products.slice(offset, offset + Number(query.get("limit"))),
    total: engine.products.length,
    ...(engine.storeName && { store: { name: engine.storeName } }),
  };
}

function answerCatalog(route: string, path: string): unknown {
  if (engine.failure) {
    const { status, code } = engine.failure;
    throw new ApiError(status, "The store failed", {
      statusCode: status,
      error: { code, message: "The store failed" },
    });
  }
  if (route === "/api/tenants/store/kinds") return engine.kinds;
  if (route === "/api/tenants/store/products") return answerShelf(path);
  return undefined;
}

const stubApi = realClient.withVerbs(async <T,>(path: string, init?: RequestInit) => {
  const method = init?.method ?? "GET";
  requested.push(method === "GET" ? path : `${method} ${path}`);
  const route = path.split("?")[0] ?? path;
  if (route.startsWith("/api/tenants/store/link")) return answerLink(method, route, init) as T;
  if (route.startsWith("/api/tenants/store/checkout")) return answerCheckout(method, route, init) as T;
  if (/^\/api\/tenants\/store\/installs\/[^/]+\/update$/.test(route)) return answerUpdate() as T;
  if (route === "/api/tenants/store/installs") return answerInstalls(method) as T;
  if (route === "/api/tenants/store/status") return engine.status as T;
  const catalog = answerCatalog(route, path);
  if (catalog !== undefined) return catalog as T;
  throw new Error(`Unexpected request ${path}`);
});

const toasts: Array<{ kind: "info" | "error"; text: string }> = [];
// Copied before the mock goes in: Bun swaps a mocked module's exports in place, so a live read of
// `realSonner.toast` would find the mock itself and recurse.
const realSonner = { ...(await import("sonner")) };
const realToast = realSonner.toast;
await mock.module("sonner", () => ({
  ...realSonner,
  toast: Object.assign(
    (text: string) => (stubbing ? toasts.push({ kind: "info", text }) : realToast(text)),
    realToast,
    { error: (text: string) => (stubbing ? toasts.push({ kind: "error", text }) : realToast.error(text)) },
  ),
}));

const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { NextIntlClientProvider } = await import("next-intl");
const { createRoot } = await import("react-dom/client");
const { WorkspaceScopeContext } = await import("@/lib/workspace-scope");
const {
  StoreCheckoutReturn,
  StoreConnection,
  StoreConnectionNotice,
  StoreProductState,
  StoreScreen,
  useStoreHolding,
  useStoreNavItem,
} = await import("@/features/store/public");
const { STORE_LINK_POLL } = await import("@/features/store/hooks/use-poll-while-pending");
const en = {
  ...(await import("@/features/store/messages/en.json")).default,
  SharedDialog: { close: "Close" },
  UiConfirmDialog: {
    confirm: "Confirm",
    cancel: "Cancel",
    pleaseWait: "Please wait…",
    consequences: "What will be lost",
  },
};

afterAll(() => {
  stubbing = false;
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete (globalThis as Record<string, unknown>)[key];
  }
});

let unmount: (() => Promise<void>) | undefined;
let mountedClient: InstanceType<typeof QueryClient> | undefined;
afterEach(async () => {
  await unmount?.();
  unmount = undefined;
  requested.length = 0;
  toasts.length = 0;
  replaced.length = 0;
  for (const key of Object.keys(sent)) delete sent[key];
  linkState = { state: "unlinked" };
  linkReplies = {};
  checkGate = null;
  disconnectGate = null;
  checkRefused = null;
  visibility = "visible";
  admin = true;
  search = "";
  tabStorage.clear();
  assigned.length = 0;
  wide = false;
  widthListeners.clear();
  observations.clear();
  shelfReply = undefined;
  checkoutReply = undefined;
  orderReply = undefined;
  library = { reachable: true, products: [] };
  libraryRead = "answer";
  installReply = undefined;
  updateReply = undefined;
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
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mountedClient = client;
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
        prices: [
          {
            id: "price-1",
            currency: "EUR",
            unitAmount: 399,
            listAmount: 499,
            promotion: null,
            kind: "one_time",
            interval: null,
          },
        ],
      }),
      product({ id: "bought", title: "Dialogues", owned: true }),
    ],
  };
  const host = await mount(<StoreScreen />);

  await until(() => expect(card(host, "Weather")).not.toBeNull());
  expect(host.textContent).toContain("Content for your servers from Theatron.");
  expect(host.textContent).toContain("2 products");
  const weather = present(card(host, "Weather"));
  expect(weather.textContent).toContain("€3.99");
  expect(weather.querySelector("s")?.textContent).toBe("€4.99");
  expect(weather.textContent).not.toContain("Owned");
  expect(present(card(host, "Dialogues")).textContent).toContain("Owned");
  expect(requested).toContain("/api/tenants/store/products?sort=featured&limit=24&offset=0");
});

test("Core passes no action, so a card offers nothing to buy; a distribution's action lands on every card", async () => {
  engine = {
    status: { enabled: true, name: "Theatron" },
    kinds: ["extension"],
    products: [product({ id: "one", title: "Weather" })],
  };
  const host = await mount(
    <StoreScreen action={(item) => <button type="button">Buy {item.title}</button>} aside={<span>Cart</span>} />,
  );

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
  expect(host.textContent).toContain("Couldn't reach store.example.test.");
  expect(host.textContent).not.toContain("keeps working");
  expect(host.textContent).toContain("Try again");
  expect(host.querySelector("article")).toBeNull();

  engine = {
    ...engine,
    failure: undefined,
    products: [product({ id: "one", title: "Weather" })],
    kinds: ["extension"],
  };
  const retry = present([...host.querySelectorAll("button")].find((button) => button.textContent === "Try again"));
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
  await until(() =>
    expect(host.textContent).toContain("store.example.test sent a reply this Studio can't read. Update Studio."),
  );
  await unmount?.();

  engine = { ...engine, failure: { status: 429, code: "RATE_LIMITED" } };
  const limited = await mount(<StoreScreen />);
  await until(() =>
    expect(limited.textContent).toContain("Too many requests to store.example.test. Try again in a moment."),
  );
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
const Header = () => (
  <>
    <StoreConnection storeName="Theatron" />
    <StoreConnectionNotice storeName="Theatron" />
  </>
);
const buttons = (host: Element) => [...host.querySelectorAll("button, a")].map((node) => node.textContent?.trim());

test("an administrator sees Connect; a member of an unlinked workspace sees nothing to press", async () => {
  linkReplies = {
    [`POST ${LINK}`]: {
      state: "pending",
      approveUrl: "https://store.example.test/connect?link=l1",
      expiresAt: "2026-01-01T00:10:00.000Z",
    },
  };
  const host = await mount(<StoreConnection storeName="Theatron" />);
  await until(() => expect(buttons(host)).toEqual(["Connect to Theatron"]));
  await unmount?.();
  admin = false;
  const memberHost = await mount(<StoreConnection storeName="Theatron" />);
  await until(() => expect(requested).toContain(LINK));
  expect(buttons(memberHost)).toEqual([]);
});

test("a pending link waits for approval, can be continued or its request cancelled, and sends no address", async () => {
  linkState = {
    state: "pending",
    approveUrl: "https://store.example.test/connect?link=l1",
    expiresAt: "2026-01-01T00:10:00.000Z",
  };
  const host = await mount(<StoreConnection storeName="Theatron" />);
  await until(() => expect(host.textContent).toContain("Waiting for approval"));
  expect(host.textContent).not.toContain("approval in Theatron");
  expect(buttons(host)).toEqual(["Cancel request", "Continue in Theatron"]);
  expect(host.querySelector("a")?.getAttribute("href")).toBe("https://store.example.test/connect?link=l1");
});

test("back from the store with a code, the link is finished once with only the link and code, and the query dropped", async () => {
  linkState = {
    state: "pending",
    approveUrl: "https://store.example.test/connect?link=l1",
    expiresAt: "2026-01-01T00:10:00.000Z",
  };
  linkReplies = {
    [`POST ${LINK}/complete`]: {
      state: "linked",
      workspace: { id: "w", name: "Synthetic Studio" },
      linkedAt: "2026-01-01T00:01:00.000Z",
    },
  };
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
  linkState = {
    state: "pending",
    approveUrl: "https://store.example.test/connect?link=l1",
    expiresAt: "2026-01-01T00:10:00.000Z",
  };
  search = "link=l1&code=c1";
  const host = await mount(<StoreConnection storeName="Theatron" />);
  await until(() => expect(host.textContent).toContain("Waiting for approval"));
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

test("back from the store without a code (declined), the link is only checked", async () => {
  linkState = {
    state: "pending",
    approveUrl: "https://store.example.test/connect?link=l1",
    expiresAt: "2026-01-01T00:10:00.000Z",
  };
  linkReplies = { [`POST ${LINK}/check`]: { state: "unlinked", ended: "declined" } };
  search = "link=l1";
  const host = await mount(<Header />);
  await until(() => expect(host.textContent).toContain("Connection declined in Theatron."));
  expect(requested.filter((call) => call.startsWith("POST"))).toEqual([`POST ${LINK}/check`]);
  expect(requested).not.toContain(`POST ${LINK}/complete`);
});

async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  });
  await act(async () => {
    jest.advanceTimersByTime(1);
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  });
}

const pendingLink: StoreLinkView = {
  state: "pending",
  approveUrl: "https://store.example.test/connect?link=l1",
  expiresAt: "2026-01-01T00:10:00.000Z",
};
const linkedView: StoreLinkView = {
  state: "linked",
  workspace: { id: "w", name: "Synthetic Studio" },
  linkedAt: "2026-01-01T00:01:00.000Z",
};
const checks = () => requested.filter((call) => call === `POST ${LINK}/check`).length;
const { every, gap, most, grace } = STORE_LINK_POLL;

async function onFakeClock(body: (host: Element) => Promise<void>) {
  jest.useFakeTimers();
  try {
    const host = await mount(<StoreConnection storeName="Theatron" />);
    for (let turn = 0; turn < 20 && !host.textContent?.includes("Waiting for approval"); turn++) await advance(5);
    expect(host.textContent).toContain("Waiting for approval");
    await body(host);
  } finally {
    jest.useRealTimers();
  }
}
const focus = () =>
  act(async () => {
    window.dispatchEvent(new window.Event("focus"));
  });
const visibilityChanged = () =>
  act(async () => {
    document.dispatchEvent(new window.Event("visibilitychange"));
  });

test("while a link waits for approval, an administrator's page checks it by itself: every 15 s in view, and when the tab comes back, never within 5 s", async () => {
  linkState = pendingLink;
  linkReplies = { [`POST ${LINK}/check`]: pendingLink };
  await onFakeClock(async () => {
    expect(checks()).toBe(0);
    await advance(every - 100);
    expect(checks()).toBe(0);
    await advance(100);
    expect(checks()).toBe(1);

    await focus();
    await advance(0);
    expect(checks()).toBe(1);
    await advance(gap);
    await focus();
    await advance(0);
    expect(checks()).toBe(2);
    await advance(every - 100);
    expect(checks()).toBe(2);
    await advance(100);
    expect(checks()).toBe(3);

    visibility = "hidden";
    await visibilityChanged();
    await advance(every * 2);
    expect(checks()).toBe(3);
    visibility = "visible";
    await visibilityChanged();
    await advance(0);
    expect(checks()).toBe(4);
  });
});

test("a failing check is not announced and waits twice as long each time, up to 2 minutes; too many requests waits 2 minutes, focus included", async () => {
  linkState = pendingLink;
  await onFakeClock(async () => {
    await advance(every);
    expect(checks()).toBe(1);
    for (const [wait, count] of [
      [every * 2, 2],
      [every * 4, 3],
      [every * 8, 4],
      [most, 5],
    ] as const) {
      await advance(wait - 100);
      expect([wait, checks()]).toEqual([wait, count - 1]);
      await advance(100);
      expect([wait, checks()]).toEqual([wait, count]);
    }
    expect(toasts).toEqual([]);

    checkRefused = "RATE_LIMITED";
    await advance(most);
    expect(checks()).toBe(6);
    await advance(gap * 2);
    await focus();
    await advance(most - gap * 2 - 100);
    expect(checks()).toBe(6);
    await advance(100);
    expect(checks()).toBe(7);
    expect(toasts).toEqual([]);
  });
});

test("an approval found by a check waits 10 s and checks again before saying the code was lost: another tab that finishes the link wins", async () => {
  linkState = pendingLink;
  linkReplies = { [`POST ${LINK}/check`]: { ...pendingLink, approved: true } };
  await onFakeClock(async (host) => {
    await advance(every);
    expect(checks()).toBe(1);
    expect(buttons(host)).toEqual(["Cancel request", "Continue in Theatron"]);
    await focus();
    await advance(grace - 100);
    expect(checks()).toBe(1);
    expect(buttons(host)).toEqual(["Cancel request", "Continue in Theatron"]);
    linkReplies = { [`POST ${LINK}/check`]: linkedView };
    await advance(100);
    expect(checks()).toBe(2);
    expect(host.textContent).toContain("Connected to Synthetic Studio");
  });
});

test("an approval still without its code after the grace says so and offers to start again; the checks stop", async () => {
  linkState = pendingLink;
  linkReplies = { [`POST ${LINK}/check`]: { ...pendingLink, approved: true } };
  await onFakeClock(async (host) => {
    await advance(every);
    await advance(grace);
    expect(checks()).toBe(2);
    expect(buttons(host)).toEqual(["Cancel request", "Start again"]);
    await advance(most * 2);
    expect(checks()).toBe(2);
  });
});

test("a check that answers after Cancel request does not bring the cancelled request back", async () => {
  linkState = pendingLink;
  let release: () => void = () => undefined;
  checkGate = new Promise<void>((done) => (release = done));
  linkReplies = { [`POST ${LINK}/check`]: pendingLink, [`DELETE ${LINK}`]: { revokedAtStore: true } };
  await onFakeClock(async (host) => {
    await advance(every);
    expect(checks()).toBe(1);
    const cancel = present([...host.querySelectorAll("button")].find((node) => node.textContent === "Cancel request"));
    await act(async () => cancel.dispatchEvent(new window.Event("click", { bubbles: true })));
    await advance(0);
    expect(buttons(host)).toEqual(["Connect to Theatron"]);
    release();
    await advance(0);
    expect(buttons(host)).toEqual(["Connect to Theatron"]);
  });
});

test("the page's checks never overlap, and a member's page never checks", async () => {
  linkState = pendingLink;
  checkGate = never;
  await onFakeClock(async (host) => {
    await advance(every);
    await advance(gap);
    await focus();
    await advance(every * 2);
    expect(checks()).toBe(1);
    expect([...host.querySelectorAll("button")].map((node) => node.hasAttribute("disabled"))).toEqual([false]);
  });
  await unmount?.();
  unmount = undefined;

  requested.length = 0;
  admin = false;
  await onFakeClock(async () => {
    await advance(every * 2);
    expect(checks()).toBe(0);
  });
});

test("after signing in on the way back, the code kept in the tab finishes the link once and is then gone", async () => {
  linkState = {
    state: "pending",
    approveUrl: "https://store.example.test/connect?link=l1",
    expiresAt: "2026-01-01T00:10:00.000Z",
  };
  linkReplies = {
    [`POST ${LINK}/complete`]: {
      state: "linked",
      workspace: { id: "w", name: "Synthetic Studio" },
      linkedAt: "2026-01-01T00:01:00.000Z",
    },
  };
  tabStorage.set("theatron.store.link-code.l1", "c1");
  tabStorage.set("theatron.store.link-code.old", "stale");
  search = "link=l1";
  const host = await mount(<StoreConnection storeName="Theatron" />);
  await until(() => expect(host.textContent).toContain("Connected to Synthetic Studio"));
  expect(sent).toEqual({ [`POST ${LINK}/complete`]: { linkId: "l1", code: "c1" } });
  expect(requested).not.toContain(`POST ${LINK}/check`);
  expect(replaced).toEqual(["/workspace/store"]);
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
  const host = await mount(<Header />);
  await until(() =>
    expect(host.querySelector("[role=status]")?.textContent).toBe(
      "The approval didn't reach this tab. Start again to connect.",
    ),
  );
  expect(requested.filter((call) => call.startsWith("POST"))).toEqual([`POST ${LINK}/check`]);
  expect(buttons(host)).toEqual(["Cancel request", "Start again"]);
  const restart = present(
    [...host.querySelectorAll("button")].find((node) => node.textContent?.includes("Start again")),
  );
  await act(async () => restart.dispatchEvent(new window.Event("click", { bubbles: true })));
  await until(() => expect(assigned).toEqual([fresh]));
  expect(requested.filter((call) => !call.startsWith("/")).slice(1)).toEqual([`DELETE ${LINK}`, `POST ${LINK}`]);
});

test("a linked workspace shows its store workspace; a member cannot disconnect", async () => {
  linkState = {
    state: "linked",
    workspace: { id: "w", name: "Synthetic Studio" },
    linkedAt: "2026-01-01T00:01:00.000Z",
  };
  admin = false;
  const host = await mount(<StoreConnection storeName="Theatron" />);
  await until(() => expect(host.textContent).toContain("Connected to Synthetic Studio"));
  expect(buttons(host)).toEqual([]);
});

test("an attempt that ended says how, and a store that cannot be reached is named", async () => {
  linkState = { state: "unlinked", ended: "declined" };
  const host = await mount(<Header />);
  await until(() => expect(host.textContent).toContain("Connection declined in Theatron."));
  expect(host.querySelector("p")?.textContent).toBe("Connection declined in Theatron.");
  const connect = present([...host.querySelectorAll("button")].find((node) => node.textContent?.includes("Connect")));
  await act(async () => connect.dispatchEvent(new window.Event("click", { bubbles: true })));
  await until(() =>
    expect(toasts).toEqual([{ kind: "error", text: "Couldn't reach Theatron. Try again in a moment." }]),
  );
  expect(host.querySelector("[role=alert]")).toBeNull();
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
  prices: [
    {
      id: "price-sword",
      currency: "EUR",
      unitAmount: 499,
      listAmount: 499,
      promotion: null,
      kind: "one_time",
      interval: null,
    },
  ],
});
const linkedState: StoreLinkView = {
  state: "linked",
  workspace: { id: "w", name: "Synthetic Studio" },
  linkedAt: "2026-01-01T00:01:00.000Z",
};
const click = async (host: Element, label: string) => {
  const button = [...host.querySelectorAll("button")].find((node) => node.textContent?.includes(label));
  if (!button) throw new Error(`No ${label} button`);
  await act(async () => button.dispatchEvent(new window.Event("click", { bubbles: true })));
};

function Panel({ item, storeName = "Theatron" }: Readonly<{ item: StoreProduct; storeName?: string }>) {
  return (
    <StoreProductState product={item} storeName={storeName}>
      {({ tags, note, action }) => (
        <>
          <div data-testid="tags">{tags}</div>
          <div data-testid="note">{note}</div>
          <div data-testid="actions">{action}</div>
        </>
      )}
    </StoreProductState>
  );
}
const tagsOf = (host: Element) =>
  [...host.querySelectorAll("[data-testid=tags] [data-slot=badge]")].map((node) => node.textContent?.trim());
const noteOf = (host: Element) => host.querySelector("[data-testid=note]")?.textContent;
const alertOf = (host: Element) => host.querySelector("[data-testid=note] [role=alert]")?.textContent;
const actionsOf = (host: Element) =>
  [...host.querySelectorAll("[data-testid=actions] button, [data-testid=actions] a")].map((node) =>
    node.textContent?.trim(),
  );

test("Buy is for a product's details only: a card offers nothing to buy", async () => {
  engine = { status: { enabled: true, name: "Theatron" }, kinds: ["item"], products: [sword] };
  const host = await mount(
    <StoreScreen
      details={({ product: item, storeName, children }) =>
        children({
          tags: null,
          note: null,
          action: (
            <button type="button">
              Buy {item.title} from {storeName}
            </button>
          ),
        })
      }
    />,
  );
  await until(() => expect(card(host, "Sword")).not.toBeNull());
  expect(present(card(host, "Sword")).textContent).not.toContain("Buy");
});

test("an administrator of a linked workspace buys: refs, the shelf's price and a quantity go out, the store's page comes back", async () => {
  linkState = linkedState;
  checkoutReply = {
    sessionId: "cs_1",
    checkoutUrl: "https://store.example.test/checkout/cs_1",
    expiresAt: "2026-01-01T00:30:00.000Z",
  };
  const host = await mount(<Panel item={sword} />);
  await until(() => expect(actionsOf(host)).toEqual(["Buy"]));
  expect(noteOf(host)).toBe("");
  expect(tagsOf(host)).toEqual([]);
  await click(host, "Buy");
  await until(() => expect(assigned).toEqual(["https://store.example.test/checkout/cs_1"]));
  expect(sent).toEqual({
    [`POST /api/tenants/store/checkout`]: {
      lines: [{ ref: { type: "item", id: "sword-1" }, priceId: "price-sword", quantity: 1 }],
    },
  });
});

test("a product the store stopped selling says so, and nothing is bought", async () => {
  linkState = linkedState;
  checkoutReply = { status: 422, code: "PRODUCT_NOT_SELLABLE" };
  const host = await mount(<Panel item={sword} />);
  await until(() => expect(actionsOf(host)).toEqual(["Buy"]));
  await click(host, "Buy");
  await until(() => expect(toasts).toEqual([{ kind: "error", text: "No longer on sale." }]));
  expect(host.querySelector("[role=alert]")).toBeNull();
  expect(assigned).toEqual([]);
});

test("a product the workspace already owns at the store says so, and nothing is bought", async () => {
  linkState = linkedState;
  checkoutReply = { status: 409, code: "PRODUCT_ALREADY_OWNED" };
  const host = await mount(<Panel item={sword} />);
  await until(() => expect(actionsOf(host)).toEqual(["Buy"]));
  await click(host, "Buy");
  await until(() => expect(toasts).toEqual([{ kind: "error", text: "This workspace already owns this product." }]));
  expect(assigned).toEqual([]);
});

test("an item offers nothing until the library says whether the workspace owns it: not while it loads, not when it fails", async () => {
  linkState = linkedState;
  for (const read of ["hang", "fail"] as const) {
    libraryRead = read;
    const host = await mount(<Panel item={sword} />);
    await until(() => expect(requested).toContain("/api/tenants/store/installs"));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(host.textContent).toBe("");
    expect(buttons(host)).toEqual([]);
    await unmount?.();
    requested.length = 0;
  }
  libraryRead = "answer";
  const host = await mount(<Panel item={sword} />);
  await until(() => expect(actionsOf(host)).toEqual(["Buy"]));
});

test("on the shelf, an item the library lists is Owned; a refunded one says so and keeps its price, to be bought again", async () => {
  const shield = product({ id: "shield-1", title: "Shield", kind: "item", prices: sword.prices });
  const bow = product({ id: "bow-1", title: "Bow", kind: "item", prices: sword.prices });
  engine = { status: { enabled: true, name: "Theatron" }, kinds: ["item"], products: [sword, shield, bow] };
  library = {
    reachable: true,
    link: "linked",
    products: [
      { productId: "sword-1", state: "installed", installedVersion: 1, latestVersion: 1, refunded: false },
      { productId: "shield-1", state: "installed", installedVersion: 1, latestVersion: 1, refunded: true },
    ],
  };
  function Page() {
    const holding = useStoreHolding();
    return <StoreScreen holding={holding} />;
  }
  const host = await mount(<Page />);
  await until(() => expect(card(host, "Shield")?.textContent).toContain("Refunded"));
  expect(present(card(host, "Shield")).textContent).toContain("€4.99");
  expect(present(card(host, "Shield")).textContent).not.toContain("Owned");
  expect(present(card(host, "Sword")).textContent).toContain("Owned");
  expect(present(card(host, "Sword")).textContent).toContain("€4.99");
  expect(present(card(host, "Bow")).textContent).not.toContain("Owned");
  expect(present(card(host, "Bow")).textContent).toContain("€4.99");
});

test("an unlinked workspace is offered Connect instead of Buy; a member is told an administrator connects", async () => {
  linkReplies = {
    [`POST ${LINK}`]: {
      state: "pending",
      approveUrl: "https://store.example.test/connect?link=l1",
      expiresAt: "2026-01-01T00:10:00.000Z",
    },
  };
  const host = await mount(<Panel item={sword} />);
  await until(() => expect(actionsOf(host)).toEqual(["Connect to Theatron"]));
  expect(noteOf(host)).toBe("");
  await click(host, "Connect to Theatron");
  await until(() => expect(assigned).toEqual(["https://store.example.test/connect?link=l1"]));
  expect(requested).not.toContain("POST /api/tenants/store/checkout");
  await unmount?.();
  admin = false;
  const member = await mount(<Panel item={sword} />);
  await until(() => expect(noteOf(member)).toBe("Ask an administrator to connect this workspace."));
  expect(actionsOf(member)).toEqual([]);
  await unmount?.();
  admin = true;
  linkState = {
    state: "pending",
    approveUrl: "https://store.example.test/connect?link=l1",
    expiresAt: "2026-01-01T00:10:00.000Z",
  };
  const pending = await mount(<Panel item={sword} />);
  await until(() => expect(noteOf(pending)).toBe("Finish connecting to buy."));
  expect(actionsOf(pending)).toEqual([]);
});

test("a member of a linked workspace sees that only administrators buy; an owned product offers nothing", async () => {
  linkState = linkedState;
  admin = false;
  const host = await mount(<Panel item={sword} />);
  await until(() => expect(noteOf(host)).toBe("Only administrators can buy."));
  expect(actionsOf(host)).toEqual([]);
  await unmount?.();
  admin = true;
  const owned = await mount(<Panel item={{ ...sword, owned: true }} />);
  await until(() => expect(requested).toContain("/api/tenants/store/installs"));
  expect(actionsOf(owned)).toEqual([]);
  expect(noteOf(owned)).toBe("");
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

test("back from the store's checkout, the purchase shows as the store reports it: pending, failed, refunded", async () => {
  engine = { status: { enabled: true, name: "Theatron" }, kinds: [], products: [] };
  search = "session=cs_1";
  for (const [state, text] of [
    ["pending", "Confirming the payment…"],
    ["failed", "Payment failed"],
  ] as const) {
    orderReply = order(state);
    const host = await mount(<StoreCheckoutReturn />);
    await until(() => expect(host.querySelector(`[data-testid=checkout-${state}]`)?.textContent).toContain(text));
    if (state !== "failed") expect(host.textContent).toContain("Sword");
    const shown = host.textContent ?? "";
    expect(shown.indexOf(text)).toBeLessThan(shown.indexOf("Back to the store"));
    expect(requested).toContain("/api/tenants/store/checkout/cs_1");
    await unmount?.();
  }
  orderReply = order("refunded");
  const refunded = await mount(<StoreCheckoutReturn />);
  await until(() => expect(refunded.textContent).toContain("Purchase refunded"));
});

test("an expired checkout says nothing was bought; an address without a session asks the engine nothing", async () => {
  engine = { status: { enabled: true, name: "Theatron" }, kinds: [], products: [] };
  search = "session=cs_1";
  orderReply = { status: 410, code: "CHECKOUT_EXPIRED" };
  const host = await mount(<StoreCheckoutReturn />);
  await until(() => expect(host.textContent).toContain("Checkout expired"));
  expect(host.textContent).toContain("Nothing was bought.");
  await unmount?.();
  requested.length = 0;
  search = "session=..%2Flink";
  const bad = await mount(<StoreCheckoutReturn />);
  await until(() => expect(bad.textContent).toContain("Purchase not found"));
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
  const host = await mount(<Panel item={{ ...sword, owned: true }} />);
  await until(() => expect(tagsOf(host)).toEqual(["Installed"]));
  expect(noteOf(host)).toBe("");
  expect(actionsOf(host)).toEqual([]);
  expect(requested).not.toContain("POST /api/tenants/store/installs");
});

test("an administrator installs an owned item; the engine's answer replaces the library", async () => {
  library = {
    reachable: true,
    products: [{ ...installed(), state: "available", installedVersion: null, at: undefined }],
  };
  installReply = {
    outcomes: [{ productId: "sword-1", version: 1, state: "installed" }],
    library: { reachable: true, products: [installed()] },
  };
  const host = await mount(<Panel item={{ ...sword, owned: true }} />);
  await until(() => expect(actionsOf(host)).toEqual(["Install"]));
  expect(tagsOf(host)).toEqual(["Owned"]);
  expect(noteOf(host)).toBe("");
  await click(host, "Install");
  await until(() => expect(tagsOf(host)).toEqual(["Installed"]));
  expect(requested.filter((call) => call === "POST /api/tenants/store/installs")).toHaveLength(1);
});

test("a failed install says why and offers Try again; a member sees why, and that an administrator installs", async () => {
  library = {
    reachable: true,
    products: [{ ...installed(), state: "failed", installedVersion: null, failure: "signature-invalid" }],
  };
  const host = await mount(<Panel item={{ ...sword, owned: true }} />);
  await until(() => expect(actionsOf(host)).toEqual(["Try again"]));
  expect(tagsOf(host)).toEqual(["Owned", "Install failed"]);
  expect(alertOf(host)).toBe("The download didn't pass verification. If it keeps failing, contact Theatron.");
  await click(host, "Try again");
  await until(() => expect(toasts).toEqual([{ kind: "error", text: "Couldn't install. Try again in a moment." }]));
  await unmount?.();
  admin = false;
  requested.length = 0;
  library = {
    reachable: true,
    products: [{ ...installed(), state: "failed", installedVersion: null, failure: "too-large" }],
  };
  const member = await mount(<Panel item={{ ...sword, owned: true }} />);
  await until(() => expect(noteOf(member)).toBe("An administrator installs it."));
  expect(tagsOf(member)).toEqual(["Owned", "Install failed"]);
  expect(actionsOf(member)).toEqual([]);
});

const updatable = (extra: Partial<StoreLibrary["products"][number]> = {}): StoreLibrary["products"][number] => ({
  ...installed(),
  latestVersion: 2,
  updateAvailable: true,
  ...extra,
});

test("a refunded item stays installed and says so, offers no Update, and can be bought again", async () => {
  linkState = linkedState;
  library = {
    reachable: true,
    link: "linked",
    products: [{ ...installed(), latestVersion: 2, refunded: true, updateAvailable: false }],
  };
  checkoutReply = {
    sessionId: "cs_1",
    checkoutUrl: "https://store.example.test/checkout/cs_1",
    expiresAt: "2026-01-01T00:30:00.000Z",
  };
  const host = await mount(<Panel item={sword} />);
  await until(() => expect(tagsOf(host)).toEqual(["Installed", "Refunded"]));
  expect(noteOf(host)).toBe("No more updates. Buy it again to get them.");
  await until(() => expect(actionsOf(host)).toEqual(["Buy"]));
  await click(host, "Buy");
  await until(() => expect(assigned).toEqual(["https://store.example.test/checkout/cs_1"]));
  expect(sent[`POST /api/tenants/store/checkout`]).toEqual({
    lines: [{ ref: { type: "item", id: "sword-1" }, priceId: "price-sword", quantity: 1 }],
  });
});

test("while a withdrawal is pending, an item says so and offers no Install, Update or Buy; a refused update says why", async () => {
  linkState = linkedState;
  library = {
    reachable: true,
    link: "linked",
    products: [{ ...installed(), latestVersion: 2, withdrawalPending: true, updateAvailable: false }],
  };
  const host = await mount(<Panel item={sword} />);
  await until(() => expect(tagsOf(host)).toEqual(["Installed", "Withdrawal pending"]));
  expect(noteOf(host)).toBe("No updates until Theatron settles the withdrawal.");
  expect(actionsOf(host)).toEqual([]);
  await unmount?.();
  library = {
    reachable: true,
    link: "linked",
    products: [{ ...installed(), state: "available", installedVersion: null, at: undefined, withdrawalPending: true }],
  };
  const available = await mount(<Panel item={sword} />);
  await until(() => expect(tagsOf(available)).toEqual(["Owned", "Withdrawal pending"]));
  expect(noteOf(available)).toBe("Nothing installs until Theatron settles the withdrawal.");
  expect(actionsOf(available)).toEqual([]);
  await unmount?.();
  library = { reachable: true, link: "linked", products: [updatable()] };
  updateReply = { status: 409, code: "STORE_PRODUCT_WITHDRAWAL_PENDING" };
  const stale = await mount(<Panel item={{ ...sword, owned: true }} />);
  await until(() => expect(actionsOf(stale)).toEqual(["Update to version 2"]));
  await click(stale, "Update to version 2");
  await until(() =>
    expect(toasts).toEqual([{ kind: "error", text: "Withdrawal pending: it can't be installed or updated yet." }]),
  );
});

test("an administrator updates an item with a newer version; the engine's answer replaces the library", async () => {
  library = { reachable: true, link: "linked", products: [updatable()] };
  updateReply = {
    outcomes: [{ productId: "sword-1", version: 2, state: "installed" }],
    library: {
      reachable: true,
      link: "linked",
      products: [{ ...installed(), installedVersion: 2, latestVersion: 2, updateAvailable: false }],
    },
  };
  const host = await mount(<Panel item={{ ...sword, owned: true }} />);
  await until(() => expect(actionsOf(host)).toEqual(["Update to version 2"]));
  expect(tagsOf(host)).toEqual(["Installed", "Update available"]);
  expect(noteOf(host)).toBe("");
  await click(host, "Update to version 2");
  await until(() => expect(tagsOf(host)).toEqual(["Installed"]));
  expect(requested.filter((call) => call === "POST /api/tenants/store/installs/sword-1/update")).toHaveLength(1);
  expect(actionsOf(host)).toEqual([]);
});

test("an update in progress is the button loading; a member is told an administrator updates", async () => {
  library = { reachable: true, link: "linked", products: [updatable()] };
  updateReply = "hang";
  const host = await mount(<Panel item={{ ...sword, owned: true }} />);
  await until(() => expect(actionsOf(host)).toEqual(["Update to version 2"]));
  await click(host, "Update to version 2");
  await until(() => expect(host.querySelector("[data-testid=store-update]")?.hasAttribute("disabled")).toBe(true));
  expect(noteOf(host)).toBe("");
  await unmount?.();
  admin = false;
  const member = await mount(<Panel item={{ ...sword, owned: true }} />);
  await until(() => expect(noteOf(member)).toBe("An administrator can update it to version 2."));
  expect(tagsOf(member)).toEqual(["Installed", "Update available"]);
  expect(actionsOf(member)).toEqual([]);
});

test("a failed update keeps the installed version, says why and offers Try again; a refused one says why", async () => {
  library = { reachable: true, link: "linked", products: [updatable({ updateFailure: "digest-mismatch" })] };
  updateReply = { status: 409, code: "STORE_PRODUCT_REFUNDED" };
  const host = await mount(<Panel item={{ ...sword, owned: true }} />);
  await until(() => expect(actionsOf(host)).toEqual(["Try again"]));
  expect(tagsOf(host)).toEqual(["Installed", "Update failed"]);
  expect(alertOf(host)).toBe(
    "The download didn't pass verification. If it keeps failing, contact Theatron. Version 1 is still installed.",
  );
  await click(host, "Try again");
  await until(() => expect(toasts).toEqual([{ kind: "error", text: "Refunded: it can't be installed or updated." }]));
});

test("without a link, installed items keep working and say to connect to update; nothing installs", async () => {
  library = {
    reachable: false,
    link: "unlinked",
    products: [updatable({ latestVersion: null, updateAvailable: false })],
  };
  const host = await mount(<Panel item={{ ...sword, owned: true }} />);
  await until(() => expect(noteOf(host)).toBe("Connect to Theatron to update or reinstall."));
  expect(tagsOf(host)).toEqual(["Installed"]);
  expect(actionsOf(host)).toEqual([]);
  await unmount?.();
  library = {
    reachable: false,
    link: "unlinked",
    products: [{ ...installed(), state: "available", installedVersion: null, at: undefined }],
  };
  const available = await mount(<Panel item={{ ...sword, owned: true }} />);
  await until(() => expect(noteOf(available)).toBe("Connect to Theatron to install it."));
  expect(tagsOf(available)).toEqual(["Owned"]);
  expect(actionsOf(available)).toEqual([]);
  await unmount?.();
  library = { reachable: false, link: "refused", products: [installed()] };
  const refused = await mount(<Panel item={{ ...sword, owned: true }} />);
  await until(() => expect(noteOf(refused)).toBe("Theatron refused this connection. Disconnect, then connect again."));
});

test("with the store unreachable, an installed item says it keeps working", async () => {
  library = { reachable: false, link: "linked", products: [{ ...installed(), latestVersion: null }] };
  const host = await mount(<Panel item={{ ...sword, owned: true }} />);
  await until(() => expect(noteOf(host)).toBe("Couldn't reach Theatron to check for updates."));
  expect(tagsOf(host)).toEqual(["Installed"]);
  expect(actionsOf(host)).toEqual([]);
});

test("an item the engine's library lists shows its install state even when the shelf does not mark it owned", async () => {
  linkState = linkedState;
  library = { reachable: true, link: "linked", products: [installed()] };
  const host = await mount(<Panel item={sword} />);
  await until(() => expect(tagsOf(host)).toEqual(["Installed"]));
  expect(actionsOf(host)).toEqual([]);
});

test("the store's header says how installed items stand: kept without a link, kept offline, updates on offer", async () => {
  library = { reachable: false, link: "unlinked", products: [installed(), { ...installed(), productId: "shield-1" }] };
  const host = await mount(<Header />);
  await until(() =>
    expect(host.querySelector("[role=status]")?.textContent).toBe(
      "Installed items keep working. Connect to update them.",
    ),
  );
  await unmount?.();
  linkState = linkedState;
  library = { reachable: false, link: "linked", products: [installed()] };
  const offline = await mount(<Header />);
  await until(() =>
    expect(offline.querySelector("[role=status]")?.textContent).toBe(
      "Couldn't reach Theatron. Installed items keep working.",
    ),
  );
  await unmount?.();
  library = {
    reachable: true,
    link: "linked",
    products: [updatable(), { ...updatable(), productId: "shield-1", refunded: true }],
  };
  const updates = await mount(<Header />);
  await until(() => expect(updates.querySelector("[role=status]")?.textContent).toBe("1 update available."));
  await unmount?.();
  library = { reachable: false, link: "refused", products: [installed()] };
  const refused = await mount(<Header />);
  await until(() =>
    expect(refused.querySelector("[role=status]")?.textContent).toBe(
      "Theatron refused this connection. Disconnect, then connect again.",
    ),
  );
});

test("a connection the store refuses is not shown as connected: the header says it is refused and keeps Disconnect", async () => {
  linkState = linkedState;
  library = { reachable: false, link: "refused", products: [installed()] };
  const host = await mount(<Header />);
  await until(() =>
    expect(host.querySelector("[role=status]")?.textContent).toBe(
      "Theatron refused this connection. Disconnect, then connect again.",
    ),
  );
  expect(host.textContent).not.toContain("Connected to");
  expect(host.textContent).toContain("Connection refused");
  expect(buttons(host)).toEqual(["Disconnect"]);
});

test("every install failure has a sentence, in English and Italian", async () => {
  const { STORE_INSTALL_FAILURES } = await import("@apeyron-engineering/store-contract");
  const { installFailureCopy } = await import("@/features/store/components/store-state");
  const it = (await import("@/features/store/messages/it.json")).default;
  for (const failure of STORE_INSTALL_FAILURES) {
    const copy = installFailureCopy(failure);
    expect(en.Store.install.failures[copy]).toBeString();
    expect(it.Store.install.failures[copy]).toBeString();
  }
  expect(Object.keys(it.Store.install).sort(compareStrings)).toEqual(
    Object.keys(en.Store.install).sort(compareStrings),
  );
  expect(Object.keys(it.Store.install.failures).sort(compareStrings)).toEqual(
    Object.keys(en.Store.install.failures).sort(compareStrings),
  );
  expect(Object.keys(it.Store.link).sort(compareStrings)).toEqual(Object.keys(en.Store.link).sort(compareStrings));
});

test("back from a paid purchase, an administrator's return installs it once and says so", async () => {
  engine = { status: { enabled: true, name: "Theatron" }, kinds: [], products: [] };
  search = "session=cs_1";
  orderReply = order("paid");
  installReply = {
    outcomes: [{ productId: "sword-1", version: 1, state: "installed" }],
    library: { reachable: true, products: [installed()] },
  };
  const host = await mount(<StoreCheckoutReturn />);
  await until(() =>
    expect(host.querySelector("[data-testid=purchase-installed]")?.textContent).toContain(
      "Sword installed. Find it in your items.",
    ),
  );
  expect(host.textContent).toContain("Purchase complete");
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
  await until(() =>
    expect(host.querySelector("[data-testid=purchase-install-failed]")?.textContent).toContain(
      "didn't pass verification",
    ),
  );
  expect(host.textContent).toContain("Paid, not installed");
  expect(host.textContent).not.toContain("Purchase complete");
  expect(buttons(host)).toEqual(["Try again", "Back to the store"]);
  await unmount?.();
  installReply = { outcomes: [], library: { reachable: true, products: [] } };
  const waiting = await mount(<StoreCheckoutReturn />);
  await until(() =>
    expect(waiting.querySelector("[data-testid=purchase-install-not-ready]")?.textContent).toContain(
      "is still preparing it",
    ),
  );
  expect(buttons(waiting)).toEqual(["Try again", "Back to the store"]);
});

test("a member's return from a paid purchase installs nothing and says an administrator does", async () => {
  engine = { status: { enabled: true, name: "Theatron" }, kinds: [], products: [] };
  search = "session=cs_1";
  orderReply = order("paid");
  admin = false;
  const host = await mount(<StoreCheckoutReturn />);
  await until(() => expect(host.textContent).toContain("Sword. An administrator installs it."));
  expect(buttons(host)).toEqual(["Back to the store"]);
  expect(requested).not.toContain("POST /api/tenants/store/installs");
});

test("a bundle bought and already installed reads as installed, not as still being prepared", async () => {
  engine = { status: { enabled: true, name: "Theatron" }, kinds: [], products: [] };
  search = "session=cs_1";
  orderReply = { ...order("paid"), lines: [{ ref: { type: "bundle", id: "pack-1" }, quantity: 1, title: "Pack" }] };
  installReply = {
    outcomes: [],
    library: {
      reachable: true,
      products: [
        { ...installed(), bundleIds: ["pack-1"] },
        { ...installed(), productId: "shield-1", bundleIds: ["pack-1"] },
      ],
    },
  };
  const host = await mount(<StoreCheckoutReturn />);
  await until(() => expect(host.querySelector("[data-testid=purchase-installed]")).not.toBeNull());
  await unmount?.();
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

test("a selector with one option is not offered: Type with one kind, Currency with one currency", async () => {
  const { StoreFilterPanel, EMPTY_FILTERS } = await import("@/features/store/components/store-filter-panel");
  const one = await mount(
    <StoreFilterPanel kinds={["item"]} currencies={["EUR"]} filters={EMPTY_FILTERS} onChange={() => {}} />,
  );
  const titles = (host: Element) => [...host.querySelectorAll("summary")].map((node) => node.textContent?.trim());
  expect(titles(one)).toEqual(["Price", "Availability", "Library"]);
  await unmount?.();
  const many = await mount(
    <StoreFilterPanel
      kinds={["item", "skin"]}
      currencies={["EUR", "COIN"]}
      filters={EMPTY_FILTERS}
      onChange={() => {}}
    />,
  );
  expect(titles(many)).toEqual(["Type", "Price", "Currency", "Availability", "Library"]);
});

const withdrawn = (extra: Partial<StoreLibrary["products"][number]> = {}) => ({
  ...installed(),
  withdrawalPending: true,
  ...extra,
});

test("never three tags: a pending withdrawal replaces a failed install's tag", async () => {
  linkState = linkedState;
  library = {
    reachable: true,
    link: "linked",
    products: [withdrawn({ state: "failed", installedVersion: null, failure: "signature-invalid" })],
  };
  const host = await mount(<Panel item={{ ...sword, owned: true }} />);
  await until(() => expect(tagsOf(host)).toEqual(["Owned", "Withdrawal pending"]));
  expect(noteOf(host)).toBe("Nothing installs until Theatron settles the withdrawal.");
  expect(actionsOf(host)).toEqual([]);
});

test("a refunded purchase with a withdrawal pending offers no Buy: the pending withdrawal wins", async () => {
  linkState = linkedState;
  library = { reachable: true, link: "linked", products: [withdrawn({ refunded: true })] };
  const host = await mount(<Panel item={sword} />);
  await until(() => expect(tagsOf(host)).toEqual(["Installed", "Withdrawal pending"]));
  expect(noteOf(host)).toBe("No updates until Theatron settles the withdrawal.");
  expect(actionsOf(host)).toEqual([]);
  await unmount?.();
  library = {
    reachable: true,
    link: "linked",
    products: [withdrawn({ refunded: true, state: "available", installedVersion: null, at: undefined })],
  };
  const loose = await mount(<Panel item={sword} />);
  await until(() => expect(tagsOf(loose)).toEqual(["Owned", "Withdrawal pending"]));
  expect(actionsOf(loose)).toEqual([]);
});

test("a connection the store refused offers no Buy and says to connect again, for what is owned or refunded and for what is not", async () => {
  linkState = linkedState;
  const again = "Theatron refused this connection. Disconnect, then connect again.";
  library = { reachable: false, link: "refused", products: [] };
  const fresh = await mount(<Panel item={sword} />);
  await until(() => expect(noteOf(fresh)).toBe(again));
  expect(actionsOf(fresh)).toEqual([]);
  await unmount?.();
  library = { reachable: false, link: "refused", products: [{ ...installed(), refunded: true }] };
  const refunded = await mount(<Panel item={sword} />);
  await until(() => expect(tagsOf(refunded)).toEqual(["Installed", "Refunded"]));
  expect(noteOf(refunded)).toBe(again);
  expect(actionsOf(refunded)).toEqual([]);
});

test("a refunded item that is not installed is offered Connect when the library link is unlinked, and nothing when refused", async () => {
  const refundedNotInstalled = { ...installed(), state: "available" as const, installedVersion: null, refunded: true };
  library = { reachable: false, link: "unlinked", products: [refundedNotInstalled] };
  const unlinked = await mount(<Panel item={sword} />);
  await until(() => expect(actionsOf(unlinked)).toEqual(["Connect to Theatron"]));
  await unmount?.();
  linkState = linkedState;
  library = { reachable: false, link: "refused", products: [refundedNotInstalled] };
  const refused = await mount(<Panel item={sword} />);
  await until(() => expect(noteOf(refused)).toBe("Theatron refused this connection. Disconnect, then connect again."));
  expect(actionsOf(refused)).toEqual([]);
});

test("a failed update keeps its reason when the store cannot be reached, and hides it while the update runs", async () => {
  library = { reachable: false, link: "linked", products: [updatable({ updateFailure: "digest-mismatch" })] };
  updateReply = "hang";
  const host = await mount(<Panel item={{ ...sword, owned: true }} />);
  await until(() =>
    expect(alertOf(host)).toBe(
      "The download didn't pass verification. If it keeps failing, contact Theatron. Version 1 is still installed.",
    ),
  );
  expect(actionsOf(host)).toEqual(["Try again"]);
  await click(host, "Try again");
  await until(() => expect(noteOf(host)).toBe("Couldn't reach Theatron to check for updates."));
  expect(alertOf(host)).toBeUndefined();
});

test("a purchase of several products says so in the plural", async () => {
  engine = { status: { enabled: true, name: "Theatron" }, kinds: [], products: [] };
  search = "session=cs_1";
  orderReply = {
    ...order("paid"),
    lines: [...order("paid").lines, { ref: { type: "item", id: "shield-1" }, quantity: 1, title: "Shield" }],
  };
  installReply = {
    outcomes: [],
    library: { reachable: true, products: [installed(), { ...installed(), productId: "shield-1" }] },
  };
  const host = await mount(<StoreCheckoutReturn />);
  await until(() => expect(host.textContent).toContain("Sword, Shield installed. Find them in your items."));
  await unmount?.();
  admin = false;
  const member = await mount(<StoreCheckoutReturn />);
  await until(() => expect(member.textContent).toContain("Sword, Shield. An administrator installs them."));
});

const shownState = (host: Element) => {
  const state = host.querySelector("[data-tone]");
  return {
    tone: state?.getAttribute("data-tone"),
    glyph: state?.querySelector("[data-slot=empty-state-icon] svg")?.getAttribute("class"),
  };
};

test("a failed store read shows the same way on the shelf and on the purchase page: out of reach or too many requests is a warning, anything else an error", async () => {
  const cases = [
    [{ status: 503, code: "STORE_UNAVAILABLE" }, "warning", "lucide-cloud-off"],
    [{ status: 429, code: "RATE_LIMITED" }, "warning", "lucide-hourglass"],
    [{ status: 500, code: "OTHER" }, "error", "lucide-circle-alert"],
  ] as const;
  for (const [failure, tone, glyph] of cases) {
    engine = { status: { enabled: true, name: "Theatron" }, kinds: [], products: [], failure };
    const shelf = await mount(<StoreScreen />);
    await until(() => expect(shelf.textContent).toContain("Couldn't load the store"));
    expect([failure.code, shownState(shelf).tone]).toEqual([failure.code, tone]);
    expect(shownState(shelf).glyph).toContain(glyph);
    await unmount?.();

    engine = { status: { enabled: true, name: "Theatron" }, kinds: [], products: [] };
    search = "session=cs_1";
    orderReply = failure;
    const purchase = await mount(<StoreCheckoutReturn />);
    await until(() => expect(purchase.textContent).toContain("Couldn't reach Theatron to check this purchase."));
    expect([failure.code, shownState(purchase).tone]).toEqual([failure.code, tone]);
    expect(shownState(purchase).glyph).toContain(glyph);
    expect(purchase.querySelector("[data-tone]")?.getAttribute("role")).toBe(tone === "error" ? "alert" : "status");
    await unmount?.();
    search = "";
  }
});

test("nothing to show is a calm fact: no products found, an empty store and no workspace are info", async () => {
  engine = { status: { enabled: true, name: "Theatron" }, kinds: ["extension"], products: [] };
  const none = await mount(<StoreScreen />);
  await until(() => expect(none.textContent).toContain("No products found"));
  expect(shownState(none).tone).toBe("info");
  await unmount?.();

  engine = { status: { enabled: true, name: "Theatron" }, kinds: [], products: [] };
  const empty = await mount(<StoreScreen />);
  await until(() => expect(empty.textContent).toContain("The store is empty"));
  expect(shownState(empty).tone).toBe("info");
  await unmount?.();

  const nowhere = await mount(<StoreScreen />, { ...scope, tenantId: null });
  await until(() => expect(nowhere.textContent).toContain("Choose a workspace to see its store."));
  expect(shownState(nowhere).tone).toBe("info");
});

const press = (host: Element, label: string) =>
  act(async () =>
    present([...host.querySelectorAll("button")].find((node) => node.textContent?.includes(label))).dispatchEvent(
      new window.Event("click", { bubbles: true }),
    ),
  );

test("a check that answers after Cancel request and Connect does not bring the old request back", async () => {
  linkState = pendingLink;
  let release: () => void = () => undefined;
  checkGate = new Promise<void>((done) => (release = done));
  const fresh = "https://store.example.test/connect?link=l2";
  linkReplies = {
    [`POST ${LINK}/check`]: pendingLink,
    [`DELETE ${LINK}`]: { revokedAtStore: true },
    [`POST ${LINK}`]: { ...pendingLink, approveUrl: fresh },
  };
  await onFakeClock(async (host) => {
    await advance(every);
    expect(checks()).toBe(1);
    await press(host, "Cancel request");
    await advance(0);
    await press(host, "Connect to Theatron");
    await advance(0);
    expect(assigned).toEqual([fresh]);
    release();
    await advance(0);
    expect(host.querySelector("a")?.getAttribute("href")).toBe(fresh);
  });
});

test("a check that answers after Start again does not bring the lost approval back", async () => {
  const fresh = "https://store.example.test/connect?link=l2";
  linkState = { ...pendingLink, approved: true };
  let release: () => void = () => undefined;
  checkGate = new Promise<void>((done) => (release = done));
  linkReplies = {
    [`POST ${LINK}/check`]: { ...pendingLink, approved: true },
    [`DELETE ${LINK}`]: { revokedAtStore: true },
    [`POST ${LINK}`]: { ...pendingLink, approveUrl: fresh },
  };
  search = "link=l1";
  const host = await mount(<StoreConnection storeName="Theatron" />);
  await until(() => expect(buttons(host)).toEqual(["Cancel request", "Start again"]));
  await until(() => expect(checks()).toBe(1));
  await press(host, "Start again");
  await until(() => expect(assigned).toEqual([fresh]));
  await until(() => expect(buttons(host)).toEqual(["Cancel request", "Continue in Theatron"]));
  release();
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(buttons(host)).toEqual(["Cancel request", "Continue in Theatron"]);
  expect(host.querySelector("a")?.getAttribute("href")).toBe(fresh);
});

test("after a Cancel request that fails, the page still waits 5 s from its last check before the next", async () => {
  linkState = pendingLink;
  linkReplies = { [`POST ${LINK}/check`]: pendingLink };
  await onFakeClock(async (host) => {
    await advance(every);
    expect(checks()).toBe(1);
    let fail: () => void = () => undefined;
    disconnectGate = new Promise<void>((done) => (fail = done));
    await press(host, "Cancel request");
    await advance(0);
    expect([...host.querySelectorAll("button")].every((node) => node.hasAttribute("disabled"))).toBe(true);
    fail();
    await advance(0);
    expect(toasts).toEqual([{ kind: "error", text: "Couldn't reach Theatron. Try again in a moment." }]);
    await advance(1_000);
    await focus();
    await advance(0);
    expect(checks()).toBe(1);
    await advance(gap);
    await focus();
    await advance(0);
    expect(checks()).toBe(2);
  });
});

const shelfOf = (count: number) =>
  Array.from({ length: count }, (_, index) => product({ id: `p-${index}`, title: `Product ${index}` }));
const sell = (count: number) => {
  engine = {
    status: { enabled: true, name: "Theatron" },
    kinds: ["extension"],
    products: shelfOf(count),
    storeName: "Theatron Shop",
  };
};
const offsets = () =>
  requested
    .filter((call) => call.startsWith("/api/tenants/store/products"))
    .map((call) => Number(new URL(call, "http://engine.example.test").searchParams.get("offset")));
const cards = (host: Element) => host.querySelectorAll("article").length;
const ends = () => [...observations].filter((entry) => entry.options?.rootMargin === "200px");
const reachEnd = () =>
  act(async () => {
    for (const { callback } of ends()) {
      callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    }
  });
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
const said = (host: Element) => [...host.querySelectorAll("[role=status]")].map((node) => node.textContent);
const toggle = (host: Element) => present(host.querySelector("button[aria-expanded]"));
const filterPanel = (host: Element) => present(host.querySelector("[data-slot=store-filters]"));
const gridClasses = (host: Element) => present(host.querySelector("article")?.parentElement).getAttribute("class");
const pressToggle = (host: Element) =>
  act(async () => toggle(host).dispatchEvent(new window.Event("click", { bubbles: true })));
const resize = (next: boolean) =>
  act(async () => {
    wide = next;
    for (const listener of widthListeners) listener();
  });
const hideOwned = async (host: Element) => {
  const option = present(
    [...host.querySelectorAll("label")].find((node) => node.textContent?.includes("Hide what the workspace owns")),
  );
  // linkedom has neither `type` nor `checked` on an input, and React reads both.
  const box = Object.assign(present(option.querySelector("input")), { type: "checkbox", checked: true });
  await act(async () => box.dispatchEvent(new window.Event("click", { bubbles: true })));
};

test("the filters arrive open on a wide screen and closed on a narrow one, and each keeps its own state", async () => {
  sell(3);
  wide = true;
  const host = await mount(<StoreScreen />);
  await until(() => expect(cards(host)).toBe(3));
  expect(toggle(host).getAttribute("aria-expanded")).toBe("true");
  expect(filterPanel(host).className.split(" ")).toContain("lg:block");
  expect(filterPanel(host).className.split(" ")).toContain("hidden");
  expect(gridClasses(host)).not.toContain("2xl:grid-cols-5");

  await resize(false);
  expect(toggle(host).getAttribute("aria-expanded")).toBe("false");
  await pressToggle(host);
  expect(toggle(host).getAttribute("aria-expanded")).toBe("true");
  expect(filterPanel(host).className.split(" ")).not.toContain("hidden");

  await resize(true);
  await pressToggle(host);
  expect(toggle(host).getAttribute("aria-expanded")).toBe("false");
  expect(filterPanel(host).className.split(" ")).toContain("lg:hidden");
  expect(gridClasses(host)).toContain("2xl:grid-cols-5");

  await resize(false);
  expect(toggle(host).getAttribute("aria-expanded")).toBe("true");
});

test("closing the filters keeps the choices and shows their number on the button", async () => {
  sell(3);
  wide = true;
  const host = await mount(<StoreScreen />);
  await until(() => expect(cards(host)).toBe(3));
  await hideOwned(host);
  await pressToggle(host);
  expect(toggle(host).getAttribute("aria-expanded")).toBe("false");
  expect(toggle(host).textContent).toBe("1");
  expect(filterPanel(host).querySelector("input")).not.toBeNull();
  await until(() => expect(requested.at(-1)).toContain("hideOwned=true"));
});

test("reaching the end of the shelf asks for the next page once, until the last one", async () => {
  sell(50);
  const host = await mount(<StoreScreen />);
  await until(() => expect(cards(host)).toBe(24));
  expect(buttons(host)).not.toContain("Load more");

  let release: () => void = () => undefined;
  shelfReply = () => new Promise<void>((done) => (release = done));
  await reachEnd();
  await reachEnd();
  await until(() => expect(said(host)).toContain("Loading products…"));
  expect(offsets()).toEqual([0, 24]);
  shelfReply = undefined;
  release();
  await until(() => expect(cards(host)).toBe(48));
  await reachEnd();
  await until(() => expect(cards(host)).toBe(50));
  expect(ends()).toEqual([]);
  expect(offsets()).toEqual([0, 24, 48]);
  expect(said(host)).not.toContain("Loading products…");
});

test("a next page that fails keeps the products, is not repeated by scrolling, and Try again continues", async () => {
  sell(30);
  const host = await mount(<StoreScreen />);
  await until(() => expect(cards(host)).toBe(24));
  shelfReply = () => refuse({ status: 429, code: "RATE_LIMITED" });
  await reachEnd();
  await until(() => expect(said(host)).toContain("Too many requests to Theatron Shop. Try again in a moment."));
  expect(cards(host)).toBe(24);
  expect(host.textContent).not.toContain("Couldn't load the store");
  expect(ends()).toEqual([]);
  await reachEnd();
  await settle();
  expect(offsets()).toEqual([0, 24]);

  shelfReply = undefined;
  await press(host, "Try again");
  await until(() => expect(cards(host)).toBe(30));
  expect(offsets()).toEqual([0, 24, 24]);
  expect(host.textContent).not.toContain("Try again");
});

test("a refresh that fails keeps the products and offers Try again", async () => {
  sell(3);
  const host = await mount(<StoreScreen />);
  await until(() => expect(cards(host)).toBe(3));
  shelfReply = () => refuse({ status: 500, code: "OTHER" });
  await act(async () => mountedClient?.refetchQueries());
  await until(() => expect(said(host)).toContain("Couldn't load the store"));
  expect(cards(host)).toBe(3);
  shelfReply = undefined;
  await press(host, "Try again");
  await until(() => expect(host.textContent).not.toContain("Try again"));
  expect(cards(host)).toBe(3);
});

test("a changed filter shows placeholders from the first page, never the previous products, and keeps the store's name", async () => {
  sell(30);
  const host = await mount(<StoreScreen />);
  await until(() => expect(cards(host)).toBe(24));
  shelfReply = () => never;
  await reachEnd();
  await hideOwned(host);
  await settle();
  expect(cards(host)).toBe(0);
  expect(said(host)).toContain("Loading products…");
  expect(offsets()).toEqual([0, 24, 0]);
  expect(host.textContent).toContain("Content for your servers from Theatron Shop.");
});

test("the end of the shelf is watched inside the container that scrolls it", async () => {
  sell(30);
  const scrolls = (element: HTMLElement | null) => {
    if (!element) return;
    Object.defineProperty(element, "scrollHeight", { configurable: true, value: 2000 });
    Object.defineProperty(element, "clientHeight", { configurable: true, value: 800 });
  };
  const host = await mount(
    <div data-overflow="auto" ref={scrolls}>
      <StoreScreen />
    </div>,
  );
  await until(() => expect(ends()).toHaveLength(1));
  expect(ends()[0]?.options?.root).toBe(host.firstElementChild);
});
