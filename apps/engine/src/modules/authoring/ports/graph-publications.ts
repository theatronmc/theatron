import type { EntityManager } from "typeorm";
import type { CompositionComponent } from "engine/modules/authoring/database/entities/composition-component.entity.ts";

/**
 * Reads the authored flow graphs of a server for a publication, under read locks, inside the
 * caller's transaction when it passes its manager and in one of its own otherwise.
 */
export abstract class GraphPublications {
  /** Hands the server's flow graph components and the transaction they were read in to `capture`. */
  abstract capture<T>(
    serverId: string,
    capture: (rows: CompositionComponent[], manager: EntityManager) => Promise<T>,
    manager?: EntityManager,
  ): Promise<T>;
}
