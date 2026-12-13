import type { ExtensionLockRef } from "../../AUTHORING_MODULE/services/server-runtime-contributor.registry.ts";

/**
 * A server's plugin reported that it runs exactly the desired installation (`ready`: the complete, digest-exact
 * artifact set of the lock, checked before the report is stored). Emitted after every accepted ready report, never
 * awaited by the report request. The plugin repeats its report while linked (every 30 seconds), so this repeats too:
 * listeners must be idempotent and cheap for a lock they already handled.
 */
export const EXTENSION_RUNTIME_READY = "extension.runtime.ready";

export interface ExtensionRuntimeReadyEvent {
  tenantId: string;
  serverId: string;
  lock: ExtensionLockRef;
}
