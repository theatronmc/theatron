import { ConflictException } from "@nestjs/common";
import type { RuntimeResource } from "@apeyron-engineering/shared-types";
import {
  EXTENSION_GRAPH_RESOURCE_KIND,
  EXTENSION_LOCK_RESOURCE_KIND,
  validateExtensionPublicationWire,
  type ExtensionContractPin,
} from "@apeyron-engineering/shared-types/extensions";

/** Read frozen publication requirements, not the author's mutable desired installation. */
export function runtimePublicationContracts(resources: RuntimeResource[]): ExtensionContractPin[] {
  const locks = resources.filter((resource) => resource.kind === EXTENSION_LOCK_RESOURCE_KIND);
  if (!locks.length && !resources.some((resource) => resource.kind === EXTENSION_GRAPH_RESOURCE_KIND)) return [];
  const [publicationLock] = locks;
  if (locks.length !== 1 || publicationLock?.key !== "server:extension-lock" || publicationLock.schemaVersion !== 1) {
    throw new ConflictException("Published graph module requirements have no valid lock");
  }
  const lock = validateExtensionPublicationWire(publicationLock.body, "publicationLock");
  if (!lock.valid) throw new ConflictException("Published graph module requirements failed integrity validation");
  return lock.value.dependencyLock.modules;
}

export function mergeRuntimeContracts(...groups: ExtensionContractPin[][]): ExtensionContractPin[] {
  // Preserve competing versions so the existing plan resolver reports the conflict. Picking a
  // winner here could remove a provider required by the still-running publication.
  const pins = new Map(groups.flat().map((pin) => [`${pin.id}@${pin.version}`, pin]));
  if (pins.size > 128)
    throw new ConflictException("Runtime module contract requirements exceed the installation bound");
  return [...pins.values()].sort((a, b) => a.id.localeCompare(b.id) || a.version.localeCompare(b.version));
}
