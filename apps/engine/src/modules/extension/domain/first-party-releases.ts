import semver from "semver";
import { contractServes } from "engine/modules/core";
import type { ExtensionRelease } from "engine/modules/extension/database/entities/extension-release.entity.ts";

/** A release as the admission pipeline records it: everything the row holds but what the database fills in. */
export type AdmittedRelease = Omit<ExtensionRelease, "id" | "createdAt" | "withdrawnAt">;

/** Publisher stamped by the Theatron extension Gradle plugin on every repository package (ADR-0114). */
export const FIRST_PARTY_PUBLISHER = "theatron:publisher";

/**
 * Audit identity for rows the platform writes without a person behind them: CI admission of
 * first-party releases and the pre-launch automatic installation. Not a user id; the audit
 * columns carry no foreign key.
 */
export const PLATFORM_ACTOR_ID = "00000000-0000-0000-0000-000000000000";

/**
 * Per extension, the highest version whose every module contract pin the server's plugin release
 * provides. A version that needs a contract the release lacks would make the server's module plan
 * conflict, so it is passed over for an older compatible one; an extension with no compatible
 * version is left out.
 */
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

/** The highest version of each extension, ordered by id. Identity is unique per target. */
export function latestPerExtension<T extends { extensionId: string; version: string }>(rows: T[]): T[] {
  const latest = new Map<string, T>();
  for (const row of rows) {
    const current = latest.get(row.extensionId);
    if (!current || semver.gt(row.version, current.version)) latest.set(row.extensionId, row);
  }
  return [...latest.values()].sort((a, b) =>
    a.extensionId < b.extensionId ? -1 : a.extensionId > b.extensionId ? 1 : 0,
  );
}
