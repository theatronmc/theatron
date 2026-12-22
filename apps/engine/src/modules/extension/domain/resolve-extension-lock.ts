import { BadRequestException, ConflictException } from "@nestjs/common";
import type { ExtensionDependencyLock } from "@apeyron-engineering/shared-types/extensions";
import type { ExtensionRelease } from "engine/modules/extension/database/entities/extension-release.entity.ts";
import semver from "semver";
import { contractServes } from "engine/modules/core";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Exact extension dependencies, not SemVer ranges: one definition and one artifact per identity. */
export async function resolveExtensionLock(
  roots: ExtensionRelease[],
  target: string,
  dependency: (id: string, version: string) => Promise<ExtensionRelease>,
): Promise<ExtensionDependencyLock> {
  const byId = new Map<string, ExtensionRelease>();
  const visiting = new Set<string>(),
    finished = new Set<string>(),
    entries = new Set<string>();
  const modules = new Map<string, string>();
  const releases: ExtensionDependencyLock["releases"] = [];
  async function visit(row: ExtensionRelease): Promise<void> {
    if (row.target !== target) throw new BadRequestException("Extension target does not match this server");
    const existing = byId.get(row.extensionId);
    if (existing && existing.id !== row.id)
      throw new ConflictException("Dependencies require conflicting extension versions");
    if (visiting.has(row.id)) throw new ConflictException("Extension dependency cycle");
    if (finished.has(row.id)) return;
    if (byId.size >= 128) throw new BadRequestException("Installation exceeds 128 extensions");
    byId.set(row.extensionId, row);
    visiting.add(row.id);
    for (const requirement of [...row.manifest.dependencies].sort((a, b) => compare(a.id, b.id)))
      await visit(await dependency(requirement.id, requirement.version));
    for (const module of row.manifest.modules) {
      // Pins of one major resolve to the newer minor, which serves both (ADR-0114, amended).
      const version = modules.get(module.id);
      const newer = version && semver.gt(version, module.version) ? version : module.version;
      if (
        version &&
        !(
          contractServes({ id: module.id, version: newer }, { id: module.id, version }) &&
          contractServes({ id: module.id, version: newer }, module)
        )
      )
        throw new ConflictException("Extensions require conflicting module contract versions");
      modules.set(module.id, newer);
      if (modules.size > 128) throw new BadRequestException("Installation exceeds 128 module contracts");
    }
    for (const entry of row.manifest.entries) {
      if (entries.has(entry.id)) throw new ConflictException("Extensions define duplicate entry identities");
      entries.add(entry.id);
    }
    visiting.delete(row.id);
    finished.add(row.id);
    releases.push({
      releaseId: row.id,
      extensionId: row.extensionId,
      version: row.version,
      manifestSha256: row.releaseEnvelope.manifestSha256,
      artifactSha256: row.artifactSha256,
    });
  }
  for (const root of [...roots].sort((a, b) => compare(a.extensionId, b.extensionId))) await visit(root);
  return {
    protocol: 1,
    target,
    roots: roots.map((row) => row.id).sort(compareCodeUnits),
    releases,
    modules: [...modules].sort(([a], [b]) => compare(a, b)).map(([id, version]) => ({ id, version })),
  };
}
