import type { ExtensionLockRef } from "engine/modules/authoring";

export const EXTENSION_RUNTIME_READY = "extension.runtime.ready";

export interface ExtensionRuntimeReadyEvent {
  tenantId: string;
  serverId: string;
  lock: ExtensionLockRef;
}
