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

export abstract class CompositionComponentPages {
  abstract findPageByComposition(
    input: CompositionComponentPageInput,
    manager?: EntityManager,
  ): Promise<CompositionComponent[]>;
}

export abstract class PlacementReader {
  abstract findByCompositionKey(compositionId: string, key: string, withDeleted?: boolean): Promise<Placement | null>;
  abstract findPageByComposition(input: PlacementPageInput): Promise<Placement[]>;
}

export abstract class ContentDefinitionReader {
  abstract countLiveDefinitions(): Promise<number>;
  abstract findById(id: string): Promise<ContentDefinition | null>;
  abstract findByOriginSourceRef(originSourceRef: string): Promise<ContentDefinition | null>;
}

export abstract class PresetSkinLookup {
  abstract findByKey(key: string): Promise<PresetSkin | null>;
}
