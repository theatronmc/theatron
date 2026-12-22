import { Injectable } from "@nestjs/common";
import { DataSource, In, Repository } from "typeorm";
import type { BedrockUpstreamProject } from "@apeyron-engineering/shared-types";
import { BedrockUpstreamArtifact } from "engine/modules/core/database/entities/bedrock-upstream-artifact.entity.ts";
import type {
  BedrockUpstreamArtifacts,
  NewBedrockUpstreamArtifact,
} from "engine/modules/core/ports/bedrock-upstream-artifacts.ts";

/**
 * The verified upstream builds (ADR-0147 §2). A PLAIN repository — platform catalog, no tenant —
 * and append-only: it wraps TypeORM's instead of extending it, so inserting and reading are the
 * only things a caller can do.
 */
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

  /** Inserts once per (project, build); a concurrent pass that got there first wins silently. */
  async record(row: NewBedrockUpstreamArtifact): Promise<void> {
    await this.repo.createQueryBuilder().insert().into(BedrockUpstreamArtifact).values(row).orIgnore().execute();
  }

  hasAny(project: BedrockUpstreamProject): Promise<boolean> {
    return this.repo.exists({ where: { project } });
  }

  /** The highest recorded GeyserMC build number of `project` (numbered across versions), or `null`. */
  async newestBuildNumber(project: "geyser" | "floodgate"): Promise<number | null> {
    const row = await this.repo
      .createQueryBuilder("artifact")
      .select(`MAX(CAST(artifact.upstream_build AS integer))`, "newest")
      .where("artifact.project = :project", { project })
      .getRawOne<{ newest: number | null }>();
    return row?.newest ?? null;
  }

  /** Upstream's publish time of the newest recorded build of `project`, usable or not. */
  async newestRecordedAt(project: BedrockUpstreamProject): Promise<Date | null> {
    const row = await this.repo.findOne({ where: { project }, order: { upstreamPublishedAt: "DESC" } });
    return row?.upstreamPublishedAt ?? null;
  }

  /** The newest build of `project` a Set may use: parseable, ordered by upstream's publish time. */
  newestUsable(project: BedrockUpstreamProject): Promise<BedrockUpstreamArtifact | null> {
    return this.repo.findOne({
      where: { project, parseable: true },
      order: { upstreamPublishedAt: "DESC", fetchedAt: "DESC" },
    });
  }
}
