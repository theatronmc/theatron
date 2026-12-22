import { createHash, randomBytes } from "node:crypto";
import {
  STORE_CONTRACT_HEADER,
  type CheckoutSessionRequest,
  type InstanceLinkStartRequest,
  type Order,
  type StoreProduct,
} from "@apeyron-engineering/store-contract";
import {
  CHECKOUT_SESSION_PATH,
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

const refuse = (code: string, status: number) => Response.json({ error: { code, message: code } }, { status });

/**
 * A store that speaks the link and checkout halves of the contract in memory: start, status, a
 * one-time exchange checked against the S256 challenge, revoke with the credential, and checkout
 * sessions opened and read with it. A test approves, declines or expires a link, and pays or lets
 * a session expire, as the person on the store's page and the payment provider would.
 */
export function stubLinkStore() {
  const links = new Map<string, StubLink>();
  const sessions = new Map<string, StubSession>();
  /** The checkout page the next session answers, when a test needs another one. */
  let checkoutPage: ((id: string) => string) | null = null;
  const credentialOf = (request: Request) => {
    const token = request.headers.get("authorization")?.replace(/^Bearer /, "");
    return [...links.values()].some(link => link.state === "exchanged" && link.token === token) ? token! : null;
  };
  const server = stubStoreServer(async request => {
    const { pathname } = new URL(request.url);
    if (request.headers.get(STORE_CONTRACT_HEADER) !== "1") return refuse("CONTRACT_VERSION_UNSUPPORTED", 400);
    if (request.method === "POST" && pathname === CHECKOUT_SESSION_PATH) {
      const token = credentialOf(request);
      if (!token) return refuse("CREDENTIAL_INVALID", 401);
      const body = checkoutSessionRequestSchema.safeParse(await request.json());
      if (!body.success) return refuse("CHECKOUT_INVALID", 400);
      if (body.data.lines.some(line => line.ref.id === OFF_SALE)) return refuse("PRODUCT_NOT_SELLABLE", 422);
      const id = "cs_" + randomBytes(24).toString("base64url");
      sessions.set(id, { id, token, request: body.data, state: "pending", createdAt: new Date().toISOString() });
      return Response.json({
        sessionId: id,
        checkoutUrl: checkoutPage?.(id) ?? `https://store.example.test/checkout/${id}`,
        expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
      }, { status: 201 });
    }
    if (request.method === "GET" && pathname.startsWith(CHECKOUT_SESSION_PATH + "/")) {
      const token = credentialOf(request);
      if (!token) return refuse("CREDENTIAL_INVALID", 401);
      const session = sessions.get(decodeURIComponent(pathname.slice(CHECKOUT_SESSION_PATH.length + 1)));
      if (!session || session.token !== token) return refuse("ORDER_NOT_FOUND", 404);
      if (session.state === "expired") return refuse("CHECKOUT_EXPIRED", 410);
      const settled = session.state === "paid" || session.state === "refunded";
      return Response.json({
        id: session.id,
        sessionId: session.id,
        state: session.state,
        lines: session.request.lines.map(line => ({ ref: line.ref, quantity: line.quantity, title: "Sword" })),
        total: settled ? { currency: "EUR", unitAmount: 499 } : null,
        waiverVersion: settled ? "3" : null,
        waiverAcceptedAt: settled ? session.createdAt : null,
        createdAt: session.createdAt,
        updatedAt: new Date().toISOString(),
        // Something a later contract adds: the engine passes on only what it knows.
        payoutReference: "po_123",
      } satisfies Order & { payoutReference: string });
    }
    if (request.method === "POST" && pathname === INSTANCE_LINK_PATH) {
      const start = instanceLinkStartRequestSchema.safeParse(await request.json());
      if (!start.success) return refuse("STORE_REQUEST_INVALID", 400);
      const linkId = crypto.randomUUID();
      links.set(linkId, { linkId, start: start.data, state: "pending" });
      return Response.json({
        linkId,
        approveUrl: `https://store.example.test/connect?link=${linkId}`,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      }, { status: 201 });
    }
    if (request.method === "GET" && pathname.startsWith(INSTANCE_LINK_PATH + "/")) {
      const link = links.get(decodeURIComponent(pathname.slice(INSTANCE_LINK_PATH.length + 1)));
      if (!link) return refuse("INSTANCE_NOT_LINKED", 404);
      const state = link.state === "exchanged" ? "approved" : link.state;
      return Response.json({ linkId: link.linkId, state, at: new Date().toISOString() });
    }
    if (request.method === "POST" && pathname === INSTANCE_LINK_EXCHANGE_PATH) {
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
    }
    if (request.method === "POST" && pathname === INSTANCE_LINK_REVOKE_PATH) {
      const token = request.headers.get("authorization")?.replace(/^Bearer /, "");
      const body = (await request.json()) as { linkId?: string };
      const link = links.get(body.linkId ?? "");
      if (!link || link.state !== "exchanged" || link.token !== token) return refuse("CREDENTIAL_INVALID", 401);
      link.state = "revoked";
      return new Response(null, { status: 204 });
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
    decline: () => void (only().state = "revoked"),
    expire: () => void (only().state = "expired"),
    /** The newest checkout session, as the store recorded it. */
    session: () => {
      const [session] = [...sessions.values()].slice(-1);
      if (!session) throw new Error("No checkout was opened");
      return session;
    },
    /** The provider confirms, or refuses, the newest session's payment; or its window closes. */
    settle: (state: StubSession["state"]) => {
      const [session] = [...sessions.values()].slice(-1);
      session!.state = state;
    },
    /** The next sessions answer this checkout page instead of the store's. */
    checkoutPageIs: (page: (id: string) => string) => void (checkoutPage = page),
  };
}
