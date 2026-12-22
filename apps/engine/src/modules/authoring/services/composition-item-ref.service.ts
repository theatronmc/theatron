import { Injectable } from "@nestjs/common";
import type { CompositionItemRefSummary, ContentDefinitionDocument } from "@apeyron-engineering/shared-types";
import { CompositionItemRefRepository } from "engine/modules/authoring/database/repositories/composition-item-ref.repository.ts";
import type { CompositionItemRef } from "engine/modules/authoring/database/entities/composition-item-ref.entity.ts";

@Injectable()
export class CompositionItemRefService {
  constructor(private readonly refs: CompositionItemRefRepository) {}
  async list(serverId: string): Promise<CompositionItemRefSummary[]> {
    return (await this.refs.listForServer(serverId)).map(summary);
  }
  async add(serverId: string, itemId: string): Promise<CompositionItemRefSummary> {
    return summary(await this.refs.add(serverId, itemId));
  }
  async remove(serverId: string, itemId: string): Promise<{ deleted: true }> {
    await this.refs.remove(serverId, itemId);
    return { deleted: true };
  }
}
function summary(ref: CompositionItemRef): CompositionItemRefSummary {
  const body = ref.definition.body as unknown as ContentDefinitionDocument;
  return {
    id: ref.id,
    compositionId: ref.compositionId,
    definitionId: ref.definitionId,
    key: ref.definition.key,
    label: ref.definition.label,
    textureHash: body.assets.find((asset) => asset.kind === "texture")?.sha256 ?? "",
    textureHashes: body.assets
      .filter((asset) => asset.kind === "texture")
      .map((asset) => asset.sha256 ?? asset.assetId),
    textureAssignments: body.assets
      .filter((asset) => asset.kind === "texture")
      .map((asset, index) => ({
        reference: asset.sourceRef ?? asset.slot ?? `layer${index}`,
        textureHash: asset.sha256 ?? asset.assetId,
      })),
    modelHash: body.assets.find((asset) => asset.kind === "model")?.sha256 ?? null,
    material: body.carrier.material,
    archived: ref.definition.archivedAt !== null,
  };
}
