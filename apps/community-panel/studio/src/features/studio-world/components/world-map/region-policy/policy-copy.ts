import type { useTranslations } from "next-intl";
import { regionPermissionState, type RegionPolicy, type RegionPermissionRule, type RegionPolicyStateField } from "@apeyron-engineering/shared-types";

type RegionPolicyT = ReturnType<typeof useTranslations<"MapRegionPolicy">>;

export function regionPolicyInheritLabel(t: RegionPolicyT, parentLabel?: string) {
  return parentLabel ? t("inheritFrom", { parent: parentLabel }) : t("inheritDefault");
}

export function stateWarningKey(
  field: RegionPolicyStateField,
  policy: RegionPolicy,
): "entryExitBlocked" | "invincibleDamage" | undefined {
  if (
    (field === "entry" || field === "exit") &&
    regionPermissionState(policy.entry) === "deny" &&
    regionPermissionState(policy.exit) === "deny"
  ) {
    return "entryExitBlocked";
  }
  if (
    field === "invincibility" &&
    policy.invincibility === "allow" &&
    policy.periodicHealth.mode === "damage"
  ) {
    return "invincibleDamage";
  }
  return undefined;
}

export type RegionPolicyState = "inherit" | "allow" | "deny";

export type RegionPermissionMode = RegionPermissionRule["mode"];
