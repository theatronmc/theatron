import type { EntityManager } from "typeorm";
import type { CompositionComponent } from "engine/modules/authoring/database/entities/composition-component.entity.ts";
import type { ContentDefinition } from "engine/modules/authoring/database/entities/content-definition.entity.ts";
import type { Placement } from "engine/modules/authoring/database/entities/placement.entity.ts";
import type { PresetSkin } from "engine/modules/authoring/database/entities/preset-skin.entity.ts";

export interface CompositionComponentPageInput {
  compositionId: string;
  kind: string | string[];
  keyPrefix?: string;
  search?: string;
  type?: string;
  limit: number;
  after: { label: string; id: string } | null;
}

export interface PlacementPageInput {
  compositionId: string;
  kinds: Array<"region" | "poi" | "spawn">;
  worldKey?: string;
  search?: string;
  limit: number;
  after: { label: string; id: string } | null;
}

/** A keyset page of a composition's live components of one kind, ordered by label. */
export abstract class CompositionComponentPages {
  /** `limit + 1` rows after `input.after`, so the caller can tell whether another page follows. */
  abstract findPageByComposition(
    input: CompositionComponentPageInput,
    manager?: EntityManager,
  ): Promise<CompositionComponent[]>;
}

/** The placements of a composition: a keyset page of regions and points, or one by key. */
export abstract class PlacementReader {
  abstract findByCompositionKey(compositionId: string, key: string, withDeleted?: boolean): Promise<Placement | null>;
  /** `limit + 1` rows after `input.after`, so the caller can tell whether another page follows. */
  abstract findPageByComposition(input: PlacementPageInput): Promise<Placement[]>;
}

/** The content definitions of the current workspace, by id or by the product they were copied from. */
export abstract class ContentDefinitionReader {
  /** What the workspace has authored and kept, archived definitions apart. */
  abstract countLiveDefinitions(): Promise<number>;
  abstract findById(id: string): Promise<ContentDefinition | null>;
  abstract findByOriginSourceRef(originSourceRef: string): Promise<ContentDefinition | null>;
}

/** A preset skin by key. */
export abstract class PresetSkinLookup {
  abstract findByKey(key: string): Promise<PresetSkin | null>;
}
