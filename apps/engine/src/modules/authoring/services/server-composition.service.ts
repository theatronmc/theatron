import { Injectable, NotFoundException } from "@nestjs/common";
import type { ServerCompositionSummary } from "@apeyron-engineering/shared-types";
import { ServerCompositionRepository } from "engine/modules/authoring/database/repositories/server-composition.repository.ts";
import type { ServerComposition } from "engine/modules/authoring/database/entities/server-composition.entity.ts";

@Injectable()
export class ServerCompositionService {
  constructor(private readonly compositions: ServerCompositionRepository) {}

  async get(serverId: string): Promise<ServerCompositionSummary> {
    const row = await this.compositions.findByServerId(serverId);
    if (!row) throw new NotFoundException("Server Composition not found");
    return this.toSummary(row);
  }

  async ensure(serverId: string): Promise<{ created: boolean; composition: ServerCompositionSummary }> {
    const existing = await this.compositions.findByServerId(serverId);
    if (existing) return { created: false, composition: this.toSummary(existing) };

    try {
      const created = await this.compositions.createForServerId(serverId);
      return { created: true, composition: this.toSummary(created) };
    } catch (error) {
      const raced = await this.compositions.findByServerId(serverId);
      if (raced) return { created: false, composition: this.toSummary(raced) };
      throw error;
    }
  }

  private toSummary(row: ServerComposition): ServerCompositionSummary {
    return {
      id: row.id,
      serverId: row.serverId,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
