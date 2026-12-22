import type { EntityManager } from "typeorm";
import type { CompositionComponent } from "engine/modules/authoring/database/entities/composition-component.entity.ts";

export abstract class GraphPublications {
  abstract capture<T>(
    serverId: string,
    capture: (rows: CompositionComponent[], manager: EntityManager) => Promise<T>,
    manager?: EntityManager,
  ): Promise<T>;
}
