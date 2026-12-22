import type { useTranslations } from "next-intl";
import type {
  BedrockPlanStatus,
  BedrockRuntimeStatus,
  ResourcePackBedrockOutcome,
  ServerLinkStatus,
} from "@apeyron-engineering/shared-types";

export type BedrockSupportT = ReturnType<typeof useTranslations<"BedrockSupport">>;

export interface BedrockStatusView {
  tone: "ok" | "waiting" | "problem" | "unknown";
  title: string;
  detail?: string;
}

/** Listening is reported by the server, without a public reachability check. */
export function describeBedrockStatus(input: {
  plan: BedrockPlanStatus | undefined;
  linkStatus: ServerLinkStatus | undefined;
  runtime: BedrockRuntimeStatus | undefined;
  t: BedrockSupportT;
}): BedrockStatusView {
  const { plan, linkStatus, runtime, t } = input;
  if (plan?.state === "unavailable") {
    return {
      tone: "waiting",
      title: t("status.unavailableTitle"),
      detail: t("status.unavailableDetail"),
    };
  }
  if (linkStatus !== "online") {
    return { tone: "unknown", title: t("status.offline") };
  }
  if (!runtime) {
    return {
      tone: "waiting",
      title: t("status.restartTitle"),
      detail: t("status.restartDetail"),
    };
  }
  if (runtime.state === "degraded") {
    return {
      tone: "problem",
      title: t("status.degradedTitle"),
      detail: runtime.reason ?? t("status.degradedDetail"),
    };
  }
  if (runtime.state === "restart-pending") {
    return {
      tone: "waiting",
      title: t("status.pendingTitle"),
      detail: t("status.pendingDetail"),
    };
  }
  const parts: string[] = [];
  if (runtime.listeningPort !== undefined) parts.push(t("status.port", { port: String(runtime.listeningPort) }));
  const versions = bedrockVersionRange(runtime.bedrockVersions);
  if (versions) parts.push(t("status.versions", { versions }));
  if (plan?.state === "ready" && runtime.setId === plan.set.setId)
    parts.push(t("status.set", { seq: String(plan.set.seq) }));
  return {
    tone: "ok",
    title: t("status.active"),
    ...(parts.length > 0 ? { detail: parts.join(" · ") } : {}),
  };
}

export function describeBedrockCustomItems(
  runtime: BedrockRuntimeStatus | undefined,
  pack: ResourcePackBedrockOutcome | null,
  t: BedrockSupportT,
): string[] {
  const items = runtime?.customItems;
  return [
    ...(pack ? [packLine(pack, t)] : []),
    ...(items?.restartPending ? [t("items.restartPending")] : []),
    ...(items?.problems ?? []),
  ];
}

function packLine(pack: ResourcePackBedrockOutcome, t: BedrockSupportT): string {
  if (pack.failure) return t("items.failed", { failure: pack.failure });
  const mapped = pack.items.filter((item) => item.outcome !== "skipped").length;
  const different = pack.items.filter((item) => item.outcome === "mapped-with-differences").length;
  return different ? t("items.builtDifferent", { mapped, different }) : t("items.built", { mapped });
}

export function bedrockVersionRange(versions: string[] | undefined): string | null {
  if (!versions || versions.length === 0) return null;
  const [first = "", ...rest] = versions;
  const last = rest.at(-1) ?? first;
  return first === last ? first : `${first}–${last}`;
}
