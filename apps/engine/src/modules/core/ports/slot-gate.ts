import type { EntityManager } from "typeorm";

/**
 * Called with a count taken under the tenant's limits lock and the lock-holding manager (so the
 * gate's own reads stay on that connection); throws to refuse the write.
 */
export type SlotGate = (current: number, manager: EntityManager) => Promise<void>;
