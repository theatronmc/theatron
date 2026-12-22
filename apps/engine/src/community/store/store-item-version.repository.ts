import { Injectable } from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";
import type { BedrockCoverage as ItemCoverage } from "@apeyron-engineering/shared-types";
import { OfficialCopySource, type OfficialItemVersion } from "../../AUTHORING_MODULE/ports/official-copy-source.ts";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";

/**
 * The item versions a workspace's store copies are pinned to. This is the Community's
 * `OfficialCopySource`: an installed copy keeps its lock and badge offline. The workspace is the
 * request's, as for every reader of the port.
 */
@Injectable()
export class StoreItemVersionRepository extends OfficialCopySource {
  constructor(
    private readonly db: DataSource,
    private readonly ctx: TenantContextService,
  ) {
    super();
  }

  /**
   * Pins an item version for the workspace. True when the version is pinned with exactly this
   * content, now or before; false when the same version was pinned with other content. With
   * `manager`, inside its transaction: the pin goes if that transaction is rolled back.
   */
  async pin({ info, body }: OfficialItemVersion, manager: EntityManager = this.db.manager): Promise<boolean> {
    const params = [
      this.ctx.requireTenantId(),
      info.platformItemVersionId,
      info.platformItemSlug,
      info.version,
      body,
      info.bedrockCoverage,
    ];
    await manager.query(
      `INSERT INTO store_item_versions (tenant_id, version_id, slug, version, body, bedrock_coverage)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
      params,
    );
    const match = await manager.query(
      `SELECT 1 FROM store_item_versions WHERE tenant_id = $1 AND version_id = $2 AND slug = $3 AND version = $4
         AND body = $5::jsonb AND bedrock_coverage IS NOT DISTINCT FROM $6::jsonb`,
      params,
    );
    return match.length === 1;
  }

  async pinnedVersion(
    versionId: string,
    manager: EntityManager = this.db.manager,
  ): Promise<OfficialItemVersion | null> {
    const [row] = await manager.query<
      { slug: string; version: number; body: OfficialItemVersion["body"]; bedrock_coverage: ItemCoverage | null }[]
    >(
      "SELECT slug, version, body, bedrock_coverage FROM store_item_versions WHERE tenant_id = $1 AND version_id = $2",
      [this.ctx.requireTenantId(), versionId],
    );
    if (!row) return null;
    return {
      info: {
        platformItemVersionId: versionId,
        platformItemSlug: row.slug,
        version: row.version,
        bedrockCoverage: row.bedrock_coverage,
      },
      body: row.body,
    };
  }

  async coverageByIds(ids: string[]): Promise<Map<string, ItemCoverage | null>> {
    if (!ids.length) return new Map();
    const rows = await this.db.query<{ version_id: string; bedrock_coverage: ItemCoverage | null }[]>(
      "SELECT version_id, bedrock_coverage FROM store_item_versions WHERE tenant_id = $1 AND version_id = ANY($2::uuid[])",
      [this.ctx.requireTenantId(), ids],
    );
    return new Map(rows.map((row) => [row.version_id, row.bedrock_coverage]));
  }
}
