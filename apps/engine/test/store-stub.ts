import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import {
  STORE_CONTRACT_HEADER,
  type CheckoutSessionRequest,
  type Entitlement,
  type InstanceLinkStartRequest,
  type ManifestFile,
  type Order,
  type StoreKeys,
  type StoreProduct,
} from "@apeyron-engineering/store-contract";
import { canonicalDigest, canonicalJson } from "@apeyron-engineering/store-contract/verify";
import {
  CHECKOUT_SESSION_PATH,
  ENTITLEMENTS_PATH,
  ITEM_DOCUMENT_PATH,
  itemAssetPath,
  STORE_KEYS_PATH,
  checkoutSessionRequestSchema,
  INSTANCE_LINK_EXCHANGE_PATH,
  INSTANCE_LINK_PATH,
  INSTANCE_LINK_REVOKE_PATH,
  instanceLinkExchangeRequestSchema,
  instanceLinkStartRequestSchema,
} from "@apeyron-engineering/store-contract/schemas";

export const sword: StoreProduct = {
  id: "8f9b4e8e-36a4-4d0e-9a51-6f0c3b8e2a11",
  kind: "item",
  subkind: null,
  slug: "sword",
  title: "Sword",
  description: null,
  media: {},
  coverUrl: null,
  rank: 1,
  refundPolicy: "withdrawal",
  version: 1,
  payload: {},
  requirements: [],
  prices: [],
  owned: false,
  components: [],
  skin: null,
  skins: null,
  item: null,
  items: null,
};

interface Seen {
  method: string;
  path: string;
  authorization: string | null;
  contract: string | null;
  cookie: string | null;
  tenant: string | null;
}

/** A store that answers with `reply` and records what it was asked. */
export function stubStoreServer(reply: (request: Request) => Response | Promise<Response>) {
  const seen: Seen[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const url = new URL(request.url);
      seen.push({
        method: request.method,
        path: url.pathname + url.search,
        authorization: request.headers.get("authorization"),
        contract: request.headers.get(STORE_CONTRACT_HEADER),
        cookie: request.headers.get("cookie"),
        tenant: request.headers.get("x-tenant-id"),
      });
      return reply(request);
    },
  });
  return { seen, origin: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}

interface StubLink {
  linkId: string;
  start: InstanceLinkStartRequest;
  state: "pending" | "approved" | "exchanged" | "revoked" | "expired";
  /** The one-time approval code, set when a person approves. */
  code?: string;
  token?: string;
}

interface StubSession {
  id: string;
  /** The credential that opened it: only that one reads it. */
  token: string;
  request: CheckoutSessionRequest;
  state: Order["state"] | "expired";
  createdAt: string;
}

/** A product the stub store no longer sells. */
export const OFF_SALE = "0b7c3d1e-0000-4000-8000-00000000dead";
/** A product the stub store says the workspace already owns. */
export const ALREADY_OWNED = "0b7c3d1e-0000-4000-8000-0000000000ed";

const refuse = (code: string, status: number) => Response.json({ error: { code, message: code } }, { status });

type Delivery = ReturnType<typeof stubDelivery>;

interface StubStoreState {
  links: Map<string, StubLink>;
  sessions: Map<string, StubSession>;
  delivery: Delivery;
  /** The checkout page the next session answers, when a test needs another one. */
  checkout: { page: ((id: string) => string) | null };
}

/** A route answers a request it owns and returns nothing for any other. */
type StubRoute = (
  request: Request,
  pathname: string,
  state: StubStoreState,
) => Response | Promise<Response> | undefined;

const bearerOf = (request: Request) => request.headers.get("authorization")?.replace(/^Bearer /, "");

const credentialOf = ({ links }: StubStoreState, request: Request) => {
  const token = bearerOf(request);
  return [...links.values()].some((link) => link.state === "exchanged" && link.token === token) ? token! : null;
};

function servedFile(delivery: Delivery, file: StubFile): Response {
  const bytes = delivery.tamper.file?.(file.path, file.bytes) ?? file.bytes;
  if (delivery.tamper.breakOff === file.path) {
    // Sends half the file, then fails the connection.
    const half = bytes.subarray(0, Math.floor(bytes.length / 2));
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(half);
          controller.error(new Error("connection reset"));
        },
      }),
      { headers: { "content-type": "application/octet-stream" } },
    );
  }
  return new Response(bytes, { headers: { "content-type": "application/octet-stream" } });
}

/** The delivery half: what the linked workspace owns, signed manifests and their files. */
function deliver(delivery: Delivery, pathname: string): Response {
  if (pathname === ENTITLEMENTS_PATH)
    return Response.json({ entitlements: delivery.entitlements.map((sold) => sold.entitlement) });
  const route = /^\/v1\/store\/entitlements\/([^/]+)\/versions\/(\d+)\/(manifest|files\/([0-9a-f]{64}))$/.exec(
    pathname,
  );
  const sold = route && delivery.entitlements.find((entry) => entry.entitlement.id === decodeURIComponent(route[1]));
  if (!route || !sold || delivery.foreign.has(sold.entitlement.id)) return refuse("ENTITLEMENT_NOT_FOUND", 404);
  if (sold.entitlement.state === "refunded" || sold.entitlement.withdrawalPending)
    return refuse("ENTITLEMENT_REFUNDED", 410);
  const version = Number(route[2]);
  const item = [sold.item, ...(sold.older ?? [])].find((entry) => entry.version === version);
  if (!item) return refuse("MANIFEST_NOT_FOUND", 404);
  if (route[3] === "manifest") {
    const manifest = delivery.manifestOf({ ...sold, item });
    delivery.served.push(manifest);
    return Response.json(manifest);
  }
  const file = item.files.find((entry) => entry.sha256 === route[4]);
  if (!file) return refuse("MANIFEST_NOT_FOUND", 404);
  delivery.downloads.push(file.path);
  return servedFile(delivery, file);
}

const openCheckout: StubRoute = async (request, pathname, state) => {
  if (request.method !== "POST" || pathname !== CHECKOUT_SESSION_PATH) return undefined;
  const token = credentialOf(state, request);
  if (!token) return refuse("CREDENTIAL_INVALID", 401);
  const body = checkoutSessionRequestSchema.safeParse(await request.json());
  if (!body.success) return refuse("CHECKOUT_INVALID", 400);
  if (body.data.lines.some((line) => line.ref.id === OFF_SALE)) return refuse("PRODUCT_NOT_SELLABLE", 422);
  if (body.data.lines.some((line) => line.ref.id === ALREADY_OWNED)) return refuse("PRODUCT_ALREADY_OWNED", 409);
  const id = "cs_" + randomBytes(24).toString("base64url");
  state.sessions.set(id, { id, token, request: body.data, state: "pending", createdAt: new Date().toISOString() });
  return Response.json(
    {
      sessionId: id,
      checkoutUrl: state.checkout.page?.(id) ?? `https://store.example.test/checkout/${id}`,
      expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
    },
    { status: 201 },
  );
};

const readCheckout: StubRoute = (request, pathname, state) => {
  if (request.method !== "GET" || !pathname.startsWith(CHECKOUT_SESSION_PATH + "/")) return undefined;
  const token = credentialOf(state, request);
  if (!token) return refuse("CREDENTIAL_INVALID", 401);
  const session = state.sessions.get(decodeURIComponent(pathname.slice(CHECKOUT_SESSION_PATH.length + 1)));
  if (!session || session.token !== token) return refuse("ORDER_NOT_FOUND", 404);
  if (session.state === "expired") return refuse("CHECKOUT_EXPIRED", 410);
  const settled = session.state === "paid" || session.state === "refunded";
  return Response.json({
    id: session.id,
    sessionId: session.id,
    state: session.state,
    lines: session.request.lines.map((line) => ({ ref: line.ref, quantity: line.quantity, title: "Sword" })),
    total: settled ? { currency: "EUR", unitAmount: 499 } : null,
    waiverVersion: settled ? "3" : null,
    waiverAcceptedAt: settled ? session.createdAt : null,
    createdAt: session.createdAt,
    updatedAt: new Date().toISOString(),
    // Something a later contract adds: the engine passes on only what it knows.
    payoutReference: "po_123",
  } satisfies Order & { payoutReference: string });
};

const readKeys: StubRoute = (request, pathname, { delivery }) =>
  request.method === "GET" && pathname === STORE_KEYS_PATH ? Response.json(delivery.keys) : undefined;

const readEntitlements: StubRoute = (request, pathname, state) => {
  if (request.method !== "GET" || !pathname.startsWith(ENTITLEMENTS_PATH)) return undefined;
  const token = credentialOf(state, request);
  if (!token) return refuse("CREDENTIAL_INVALID", 401);
  return deliver(state.delivery, pathname);
};

const startLink: StubRoute = async (request, pathname, { links }) => {
  if (request.method !== "POST" || pathname !== INSTANCE_LINK_PATH) return undefined;
  const start = instanceLinkStartRequestSchema.safeParse(await request.json());
  if (!start.success) return refuse("STORE_REQUEST_INVALID", 400);
  const linkId = crypto.randomUUID();
  links.set(linkId, { linkId, start: start.data, state: "pending" });
  return Response.json(
    {
      linkId,
      approveUrl: `https://store.example.test/connect?link=${linkId}`,
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    },
    { status: 201 },
  );
};

const readLink: StubRoute = (request, pathname, { links }) => {
  if (request.method !== "GET" || !pathname.startsWith(INSTANCE_LINK_PATH + "/")) return undefined;
  const link = links.get(decodeURIComponent(pathname.slice(INSTANCE_LINK_PATH.length + 1)));
  if (!link) return refuse("INSTANCE_NOT_LINKED", 404);
  const state = link.state === "exchanged" ? "approved" : link.state;
  return Response.json({ linkId: link.linkId, state, at: new Date().toISOString() });
};

const exchangeLink: StubRoute = async (request, pathname, { links }) => {
  if (request.method !== "POST" || pathname !== INSTANCE_LINK_EXCHANGE_PATH) return undefined;
  const body = instanceLinkExchangeRequestSchema.safeParse(await request.json());
  if (!body.success) return refuse("STORE_REQUEST_INVALID", 400);
  const link = links.get(body.data.linkId);
  if (!link) return refuse("INSTANCE_NOT_LINKED", 404);
  if (link.state === "pending") return refuse("LINK_PENDING", 409);
  if (link.state === "exchanged") return refuse("LINK_ALREADY_EXCHANGED", 409);
  if (link.state !== "approved") return refuse("LINK_EXPIRED", 409);
  const challenge = createHash("sha256").update(body.data.verifier, "ascii").digest("base64url");
  if (challenge !== link.start.verifierChallenge) return refuse("VERIFIER_MISMATCH", 403);
  if (body.data.code !== link.code) return refuse("LINK_CODE_MISMATCH", 403);
  link.state = "exchanged";
  link.token = "stub-token-" + crypto.randomUUID();
  return Response.json({ instanceToken: link.token, workspace: { id: "store-ws-1", name: "Synthetic Studio" } });
};

const revokeLink: StubRoute = async (request, pathname, { links }) => {
  if (request.method !== "POST" || pathname !== INSTANCE_LINK_REVOKE_PATH) return undefined;
  const token = bearerOf(request);
  const body = (await request.json()) as { linkId?: string };
  const link = links.get(body.linkId ?? "");
  if (!link || link.state !== "exchanged" || link.token !== token) return refuse("CREDENTIAL_INVALID", 401);
  link.state = "revoked";
  return new Response(null, { status: 204 });
};

const STUB_ROUTES: StubRoute[] = [
  openCheckout,
  readCheckout,
  readKeys,
  readEntitlements,
  startLink,
  readLink,
  exchangeLink,
  revokeLink,
];

/**
 * A store that speaks the link and checkout halves of the contract in memory: start, status, a
 * one-time exchange checked against the S256 challenge, revoke with the credential, and checkout
 * sessions opened and read with it. A test approves, declines or expires a link, and pays or lets
 * a session expire, as the person on the store's page and the payment provider would.
 */
export function stubLinkStore() {
  const state: StubStoreState = {
    links: new Map<string, StubLink>(),
    sessions: new Map<string, StubSession>(),
    delivery: stubDelivery(),
    checkout: { page: null },
  };
  const { links, sessions, delivery } = state;
  /** While true, the store answers nothing but `STORE_UNAVAILABLE`, as one that is down. */
  const outage = { down: false };
  const server = stubStoreServer(async (request) => {
    const { pathname } = new URL(request.url);
    if (outage.down) return refuse("STORE_UNAVAILABLE", 503);
    if (request.headers.get(STORE_CONTRACT_HEADER) !== "1") return refuse("CONTRACT_VERSION_UNSUPPORTED", 400);
    for (const route of STUB_ROUTES) {
      const response = await route(request, pathname, state);
      if (response) return response;
    }
    return refuse("STORE_REQUEST_INVALID", 404);
  });
  const only = () => {
    const [link] = [...links.values()].slice(-1);
    if (!link) throw new Error("No link was started");
    return link;
  };
  return {
    ...server,
    links,
    /** The newest link, as the store recorded it. */
    latest: only,
    /** A person approves the newest link; the answer is the code their browser carries back. */
    approve: () => {
      const link = only();
      link.state = "approved";
      link.code = randomBytes(32).toString("base64url");
      return { linkId: link.linkId, code: link.code };
    },
    decline: () => {
      only().state = "revoked";
    },
    expire: () => {
      only().state = "expired";
    },
    /** The newest checkout session, as the store recorded it. */
    session: () => {
      const [session] = [...sessions.values()].slice(-1);
      if (!session) throw new Error("No checkout was opened");
      return session;
    },
    /** The provider confirms, or refuses, the newest session's payment; or its window closes. */
    settle: (next: StubSession["state"]) => {
      const [session] = [...sessions.values()].slice(-1);
      session.state = next;
    },
    delivery,
    outage,
    /** The next sessions answer this checkout page instead of the store's. */
    checkoutPageIs: (page: (id: string) => string) => {
      state.checkout.page = page;
    },
  };
}

/** One file of a stub item, as the store keeps it. */
export interface StubFile {
  path: string;
  bytes: Uint8Array;
  sha256: string;
}

/** An item version the stub store delivers. */
export interface StubItem {
  productId: string;
  version: number;
  slug: string;
  files: StubFile[];
}

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const fileOf = (path: string, bytes: Uint8Array): StubFile => ({ path, bytes, sha256: sha(bytes) });

/** A small PNG-like texture: the engine checks size and digest, not pixels. */
export const texture = (seed: string) => new TextEncoder().encode(`\x89PNG synthetic texture ${seed}`);

/**
 * A synthetic item as a store would deliver it: a valid content definition that binds one texture,
 * its document at `item.json`, the texture at its asset path. Change it with `edit` (the document
 * before it is written).
 */
export function stubItem(
  slug: string,
  {
    productId = crypto.randomUUID(),
    version = 1,
    art: seed = slug,
    edit,
  }: { productId?: string; version?: number; art?: string; edit?: (document: Record<string, unknown>) => void } = {},
): StubItem {
  const art = texture(seed);
  const document: Record<string, unknown> = {
    kind: "item",
    productVersionId: crypto.randomUUID(),
    itemVersionId: crypto.randomUUID(),
    itemVersion: version,
    slug,
    bedrockCoverage: { level: "full", reasons: [] },
    document: {
      schemaVersion: 2,
      preset: "item",
      presentation: { name: `Synthetic ${slug}` },
      carrier: { material: "minecraft:stick" },
      dataComponents: {},
      capabilities: [],
      assets: [{ id: "tex", kind: "texture", assetId: `theatron:item/${slug}`, sha256: sha(art) }],
      recipes: [],
      mechanics: [],
    },
  };
  edit?.(document);
  return {
    productId,
    version,
    slug,
    files: [
      fileOf(ITEM_DOCUMENT_PATH, new TextEncoder().encode(canonicalJson(document))),
      fileOf(itemAssetPath(sha(art), "texture"), art),
    ],
  };
}

interface Sold {
  entitlement: Entitlement;
  /** The newest version, and the earlier ones the owner may still pull. */
  item: StubItem;
  older?: StubItem[];
}

/**
 * The stub store's delivery: an Ed25519 key generated per run (never stored), what the linked
 * workspace owns, and ways to tamper with what it sends, as a broken or hostile store would.
 */
function stubDelivery() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = (key: KeyObject) => key.export({ type: "spki", format: "der" }).subarray(12).toString("base64url");
  const keys: StoreKeys = {
    keys: [{ keyId: "stub-key-1", algorithm: "Ed25519", publicKey: raw(publicKey), retiredAt: null }],
  };
  const state = {
    keys,
    entitlements: [] as Sold[],
    /** Entitlements listed but refused as another workspace's. */
    foreign: new Set<string>(),
    /** The manifests served, and the files, by path, in order. */
    served: [] as Record<string, unknown>[],
    downloads: [] as string[],
    tamper: {} as {
      /** Changes the manifest after it is signed (a forged or altered manifest). */
      afterSigning?: (manifest: Record<string, unknown>) => Record<string, unknown>;
      /** Signs with this key instead, under the same key id. */
      signWith?: KeyObject;
      /** Names this key id instead of the published one. */
      keyId?: string;
      /** Changes a manifest file entry before signing. */
      entry?: (file: ManifestFile) => ManifestFile;
      /** Changes a file's bytes as sent. */
      file?: (path: string, bytes: Uint8Array) => Uint8Array;
      /** Breaks the connection half-way through this file. */
      breakOff?: string;
      /** Signs a manifest for this product instead. */
      productId?: string;
    },
    /** The workspace now owns `item` (bought alone, or in `bundleId`). */
    sell(item: StubItem, { bundleId, orderId = crypto.randomUUID() }: { bundleId?: string; orderId?: string } = {}) {
      const entitlement: Entitlement = {
        id: crypto.randomUUID(),
        orderId,
        productRef: { type: "item", id: item.productId },
        latestVersion: item.version,
        state: "active",
        ...(bundleId && { bundleRef: { type: "bundle", id: bundleId } }),
        grantedAt: new Date().toISOString(),
        refundedAt: null,
      };
      state.entitlements.push({ entitlement, item });
      return entitlement;
    },
    /** The store publishes a newer version of an item: every owner's entitlement now names it. */
    publish(next: StubItem) {
      for (const sold of state.entitlements) {
        if (sold.item.productId !== next.productId) continue;
        sold.older = [sold.item, ...(sold.older ?? [])];
        sold.item = next;
        sold.entitlement = { ...sold.entitlement, latestVersion: next.version };
      }
    },
    refund(entitlementId: string) {
      const sold = state.entitlements.find((entry) => entry.entitlement.id === entitlementId)!;
      const entitlement = { ...sold.entitlement };
      delete entitlement.withdrawalPending;
      sold.entitlement = { ...entitlement, state: "refunded", refundedAt: new Date().toISOString() };
    },
    /** The buyer asks to withdraw: the purchase still stands, but nothing of it is served until settled. */
    withdraw(entitlementId: string) {
      const sold = state.entitlements.find((entry) => entry.entitlement.id === entitlementId)!;
      sold.entitlement = { ...sold.entitlement, withdrawalPending: true };
    },
    manifestOf({ entitlement, item }: Sold) {
      const { tamper } = state;
      const files: ManifestFile[] = item.files.map((file) => {
        const entry = {
          path: file.path,
          size: file.bytes.length,
          sha256: file.sha256,
          url: `${ENTITLEMENTS_PATH}/${entitlement.id}/versions/${item.version}/files/${file.sha256}`,
        };
        return tamper.entry?.(entry) ?? entry;
      });
      const document = {
        contract: 1,
        product: { productId: tamper.productId ?? item.productId, version: item.version },
        files,
        issuedAt: new Date().toISOString(),
        keyId: tamper.keyId ?? "stub-key-1",
      };
      const digest = canonicalDigest(document);
      const signature = sign(null, Buffer.from(digest, "hex"), tamper.signWith ?? privateKey).toString("base64url");
      const signed = { ...document, digest, signature };
      return tamper.afterSigning?.(signed) ?? signed;
    },
  };
  return state;
}
