import { STORE_CONTRACT_HEADER, type StoreProduct } from "@apeyron-engineering/store-contract";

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
  path: string;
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
        path: url.pathname + url.search,
        contract: request.headers.get(STORE_CONTRACT_HEADER),
        cookie: request.headers.get("cookie"),
        tenant: request.headers.get("x-tenant-id"),
      });
      return reply(request);
    },
  });
  return { seen, origin: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}
