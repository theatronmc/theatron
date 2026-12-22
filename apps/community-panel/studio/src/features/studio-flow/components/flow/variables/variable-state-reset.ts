import type { useTranslations } from "next-intl";
import type { StoryVariablesResetOutcome } from "@apeyron-engineering/shared-types";
import type { ModerateIntentResult } from "@/api/control-intents";

export type VariableStateResetT = ReturnType<typeof useTranslations<"FlowVariablesReset">>;

/** Target a variable by key or pass `null` to reset every variable on the server. */
export type VariableStateResetTarget = { key: string; label: string } | null;

export type VariableStateResetOutcome = { ok: true; message: string } | { ok: false; message: string };

const ERROR_KEYS: Record<string, string> = {
  "server-offline": "serverOffline",
  SERVER_OFFLINE: "serverOffline",
  "server-disconnected": "serverDisconnected",
  "module-unavailable": "moduleUnavailable",
  no_active_namespace: "noActiveNamespace",
  unknown_variable: "unknownVariable",
  rewards_in_flight: "rewardsInFlight",
  story_state_unavailable: "storyStateUnavailable",
};

/** Tenant Support Mode can view Story State but cannot request a reset. */
export function canResetVariableState(scope: { isWorkspaceAdmin: boolean; isSupportMode: boolean }): boolean {
  return scope.isWorkspaceAdmin && !scope.isSupportMode;
}

export function variableStateResetUnavailableReason(
  link:
    | {
        status?: string;
        moduleHealth?: { loaded: string[] } | null;
      }
    | undefined,
  t: VariableStateResetT,
): string | null {
  if (!link || link.status !== "online") return t("serverOffline");
  if (link.moduleHealth?.loaded.includes("quest") !== true) return t("moduleUnavailable");
  return null;
}

export function variableStateResetOutcome(
  result: ModerateIntentResult,
  t: VariableStateResetT,
): VariableStateResetOutcome {
  if (result.status === "acked" && result.result?.ok) {
    const outcome = result.result.outcome as unknown as StoryVariablesResetOutcome | null | undefined;
    const cleared = typeof outcome?.clearedValues === "number" ? outcome.clearedValues : 0;
    return { ok: true, message: t("done", { count: cleared }) };
  }
  if (result.status === "dispatched") {
    return { ok: false, message: t("notAnswered") };
  }
  const error = result.result?.error;
  if (!error && result.status === "rejected") {
    return { ok: false, message: t("offlineOrNoModule") };
  }
  return {
    ok: false,
    message: error && Object.hasOwn(ERROR_KEYS, error) ? t(ERROR_KEYS[error] as never) : t("failed"),
  };
}
