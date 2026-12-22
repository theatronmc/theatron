import process from "node:process";
import { URL } from "node:url";
import intl from "next-intl/plugin";

const source = new URL(process.env.COMMUNITY_SOURCE_URL ?? "https://github.com/theatronmc/theatron");
if (source.protocol !== "https:" || source.username || source.password || source.search || source.hash) {
  throw new Error("COMMUNITY_SOURCE_URL must be a public HTTPS URL without credentials, query or fragment");
}

export default intl("./src/request.ts")({
  devIndicators: false,
  // The store link's return carries a one-time code in the address, and a checkout's return its
  // session: never send either on as a referrer.
  async headers() {
    const noReferrer = [{ key: "Referrer-Policy", value: "no-referrer" }];
    return [
      { source: "/store/link/return", headers: noReferrer },
      { source: "/workspace/store", headers: noReferrer },
      { source: "/store/checkout/return", headers: noReferrer },
      { source: "/workspace/store/checkout", headers: noReferrer },
    ];
  },
  env: { NEXT_PUBLIC_COMMUNITY_SOURCE_URL: source.href },
  output: process.env.COMMUNITY_STANDALONE === "1" ? "standalone" : undefined,
  outputFileTracingRoot: new URL("../../../", import.meta.url).pathname,
  webpack(config) {
    config.module.rules.push({ test: /\.obj$/i, type: "asset/source" });
    return config;
  },
  transpilePackages: [
    "@apeyron-engineering/shared-types",
    "@apeyron-engineering/shared-components",
    "deepslate",
    "minecraft-renderer",
  ],
  experimental: { optimizePackageImports: ["@apeyron-engineering/shared-types"] },
});
