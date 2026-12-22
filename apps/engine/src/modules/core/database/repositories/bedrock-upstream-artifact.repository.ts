import { Injectable } from "@nestjs/common";
import { DataSource, In, Repository } from "typeorm";
import type { BedrockUpstreamProject } from "@apeyron-engineering/shared-types";
import { BedrockUpstreamArtifact } from "engine/modules/core/database/entities/bedrock-upstream-artifact.entity.ts";
import type {
  BedrockUpstreamArtifacts,
  NewBedrockUpstreamArtifact,
} from "engine/modules/core/ports/bedrock-upstream-artifacts.ts";

@Injectable()
export class BedrockUpstreamArtifactRepository implements BedrockUpstreamArtifacts {
  private readonly repo: Repository<BedrockUpstreamArtifact>;

  constructor(dataSource: DataSource) {
    this.repo = dataSource.getRepository(BedrockUpstreamArtifact);
  }

  findById(id: string): Promise<BedrockUpstreamArtifact | null> {
    return this.repo.findOne({ where: { id } });
  }

  async findByIds(ids: string[]): Promise<Map<string, BedrockUpstreamArtifact>> {
    if (ids.length === 0) return new Map();
    const rows = await this.repo.find({ where: { id: In([...new Set(ids)]) } });
    return new Map(rows.map((row) => [row.id, row]));
  }

  findBuild(project: BedrockUpstreamProject, upstreamBuild: string): Promise<BedrockUpstreamArtifact | null> {
    return this.repo.findOne({ where: { project, upstreamBuild } });
  }

  async record(row: NewBedrockUpstreamArtifact): Promise<void> {
    await this.repo.createQueryBuilder().insert().into(BedrockUpstreamArtifact).values(row).orIgnore().execute();
  }

  hasAny(project: BedrockUpstreamProject): Promise<boolean> {
    return this.repo.exists({ where: { project } });
  }

  async newestBuildNumber(project: "geyser" | "floodgate"): Promise<number | null> {
    const row = await this.repo
      .createQueryBuilder("artifact")
      .select(`MAX(CAST(artifact.upstream_build AS integer))`, "newest")
      .where("artifact.project = :project", { project })
      .getRawOne<{ newest: number | null }>();
    return row?.newest ?? null;
  }

  async newestRecordedAt(project: BedrockUpstreamProject): Promise<Date | null> {
    const row = await this.repo.findOne({ where: { project }, order: { upstreamPublishedAt: "DESC" } });
    return row?.upstreamPublishedAt ?? null;
  }

  newestUsable(project: BedrockUpstreamProject): Promise<BedrockUpstreamArtifact | null> {
    return this.repo.findOne({
      where: { project, parseable: true },
      order: { upstreamPublishedAt: "DESC", fetchedAt: "DESC" },
    });
  }
}
