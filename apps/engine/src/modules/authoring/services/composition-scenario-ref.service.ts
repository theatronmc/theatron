import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import type {
  CompositionScenarioRefSummary,
  CreateCompositionScenarioRefInput,
} from "@apeyron-engineering/shared-types";
import { CompositionScenarioRefRepository } from "engine/modules/authoring/database/repositories/composition-scenario-ref.repository.ts";
import { ScenarioVersionRepository } from "engine/modules/authoring/database/repositories/scenario-version.repository.ts";
import { ServerCompositionRepository } from "engine/modules/authoring/database/repositories/server-composition.repository.ts";
import type { CompositionScenarioRef } from "engine/modules/authoring/database/entities/composition-scenario-ref.entity.ts";

@Injectable()
export class CompositionScenarioRefService {
  constructor(
    private readonly refs: CompositionScenarioRefRepository,
    private readonly compositions: ServerCompositionRepository,
    private readonly versions: ScenarioVersionRepository,
  ) {}

  async list(compositionId: string): Promise<CompositionScenarioRefSummary[]> {
    await this.requireComposition(compositionId);
    const rows = await this.refs.findByComposition(compositionId);
    return rows.map((row) => this.toSummary(row));
  }

  async add(compositionId: string, dto: CreateCompositionScenarioRefInput): Promise<CompositionScenarioRefSummary> {
    await this.requireComposition(compositionId);
    const version = await this.versions.findById(dto.scenarioVersionId);
    if (!version) throw new NotFoundException("Scenario version not found");
    const existing = await this.refs.findByCompositionAndVersion(compositionId, dto.scenarioVersionId);
    if (existing) {
      throw new ConflictException(`Version "${version.version}" is already linked to this Composition.`);
    }
    const saved = await this.refs.link(compositionId, dto.scenarioVersionId);
    const full = await this.refs.findById(saved.id);
    if (!full) throw new NotFoundException("Scenario reference not found");
    return this.toSummary(full);
  }

  async remove(id: string): Promise<{ deleted: true }> {
    const affected = await this.refs.unlink(id);
    if (affected === 0) throw new NotFoundException("Scenario reference not found");
    return { deleted: true };
  }

  private async requireComposition(id: string): Promise<void> {
    const composition = await this.compositions.findById(id);
    if (!composition) throw new NotFoundException("Composition not found");
  }

  private toSummary(row: CompositionScenarioRef): CompositionScenarioRefSummary {
    return {
      id: row.id,
      compositionId: row.compositionId,
      scenarioVersionId: row.scenarioVersionId,
      scenarioId: row.scenarioVersion.scenarioId,
      scenarioTitle: row.scenarioVersion.scenario.title,
      version: row.scenarioVersion.version,
      contentHash: row.scenarioVersion.contentHash,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
