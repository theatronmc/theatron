import semver from "semver";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";
import { contractServes } from "engine/modules/core";
import type { ExtensionRelease } from "engine/modules/extension/database/entities/extension-release.entity.ts";

export type AdmittedRelease = Omit<ExtensionRelease, "id" | "createdAt" | "withdrawnAt">;

export const FIRST_PARTY_PUBLISHER = "theatron:publisher";

export const PLATFORM_ACTOR_ID = "00000000-0000-0000-0000-000000000000";

export function newestCompatiblePerExtension<
  T extends {
    extensionId: string;
    version: string;
    manifest: { modules: Array<{ id: string; version: string }> };
  },
>(rows: T[], provided: Array<{ id: string; version: string }>): T[] {
  return latestPerExtension(
    rows.filter((row) =>
      row.manifest.modules.every((pin) => provided.some((contract) => contractServes(contract, pin))),
    ),
  );
}

export function latestPerExtension<T extends { extensionId: string; version: string }>(rows: T[]): T[] {
  const latest = new Map<string, T>();
  for (const row of rows) {
    const current = latest.get(row.extensionId);
    if (!current || semver.gt(row.version, current.version)) latest.set(row.extensionId, row);
  }
  return [...latest.values()].sort((a, b) => compareCodeUnits(a.extensionId, b.extensionId));
}
