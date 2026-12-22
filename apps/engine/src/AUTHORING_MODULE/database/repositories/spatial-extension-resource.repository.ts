import { extensionStandardSchema, type ExtensionResourceOption } from "@apeyron-engineering/shared-types/extensions";
import { Injectable, UnprocessableEntityException } from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";
import type { ExtensionResourceCatalogRequest } from "../../../CORE_MODULE/services/extension-resource.registry.ts";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { ModuleRegistry } from "../../modules/module.registry.ts";
import { ContentKindRegistry } from "../../schemas/content-kind.registry.ts";
import { Placement } from "../entities/placement.entity.ts";
import { ServerComposition } from "../entities/server-composition.entity.ts";
import { projectedNpcPages, projectedPlacePages } from "./flow-book-state.ts";

export interface SpatialExtensionSource {
  key: string;
  label: string;
  origin: "direct" | "scenario";
  body: Record<string, unknown>;
}

type SpatialKind = "region" | "world-point" | "npc";

/** All joins carry tenant scope; immutable Scenario sources use their compiled origin. */
@Injectable()
export class SpatialExtensionResourceRepository extends TenantScopedRepository<Placement> {
  constructor(
    data: DataSource,
    context: TenantContextService,
    private readonly kinds: ContentKindRegistry,
    private readonly modules: ModuleRegistry,
  ) {
    super(data.getRepository(Placement), context);
  }

  async catalog(serverId: string, kind: SpatialKind, query: ExtensionResourceCatalogRequest) {
    const manager = this.unscoped().manager;
    const composition = await manager.findOne(ServerComposition, {
      where: { tenantId: this.tenantCtx.requireTenantId(), serverId },
    });
    return composition ? this.select(composition.id, kind, query, manager, false) : [];
  }

  async freeze(
    serverId: string,
    kind: SpatialKind,
    keys: string[],
    manager: EntityManager,
  ): Promise<SpatialExtensionSource[]> {
    const tenantId = this.tenantCtx.requireTenantId();
    if (!keys.length) return [];
    const composition = await manager.findOne(ServerComposition, {
      where: { tenantId, serverId },
      lock: { mode: "pessimistic_read" },
    });
    if (!composition) return [];
    // A stored row is locked here. A page's rows — an NPC's (Sprint 154d), a Region's or a point's
    // (Sprint 155b) — are locked with the book by `pagePlacements`.
    const directKeys =
      kind === "npc"
        ? []
        : kind === "region"
          ? keys
              .filter((key) => key.startsWith("direct:placement/"))
              .map((key) => key.slice("direct:placement/".length))
          : keys;
    if (directKeys.length)
      await manager.query(
        `
      SELECT id FROM placements WHERE tenant_id = $1 AND composition_id = $2
        AND kind = $4 AND deleted_at IS NULL AND
        (CASE WHEN $4 = 'region' THEN key ELSE body ->> 'key' END) = ANY($3::text[])
      ORDER BY id FOR SHARE`,
        [tenantId, composition.id, directKeys, kind],
      );
    // Protect both membership removal and immutable source rows through final acceptance.
    // Reading only IDs avoids transferring manifests just to acquire their row locks.
    await manager.query(
      `
      SELECT ref.id FROM composition_scenario_refs ref
      JOIN scenario_versions version ON version.id = ref.scenario_version_id AND version.tenant_id = ref.tenant_id
      WHERE ref.tenant_id = $1 AND ref.composition_id = $2
      ORDER BY ref.id FOR SHARE OF ref, version`,
      [tenantId, composition.id],
    );
    return this.select(composition.id, kind, { keys, limit: 129 }, manager, true);
  }

  private select(
    compositionId: string,
    kind: SpatialKind,
    query: ExtensionResourceCatalogRequest,
    manager: EntityManager,
    withBody: true,
  ): Promise<SpatialExtensionSource[]>;
  private select(
    compositionId: string,
    kind: SpatialKind,
    query: ExtensionResourceCatalogRequest,
    manager: EntityManager,
    withBody: false,
  ): Promise<ExtensionResourceOption[]>;
  private async select(
    compositionId: string,
    kind: SpatialKind,
    query: ExtensionResourceCatalogRequest,
    manager: EntityManager,
    withBody: boolean,
  ): Promise<Array<SpatialExtensionSource | ExtensionResourceOption>> {
    const tenantId = this.tenantCtx.requireTenantId();
    const values: unknown[] = [
      tenantId,
      compositionId,
      kind,
      kind === "world-point" ? "1" : "2",
      kind === "world-point" ? "theatron:world.point" : kind,
    ];
    const where = [
      "key ~ '^[a-zA-Z0-9]'",
      "key !~ '[^a-zA-Z0-9._:/-]'",
      `length(key) <= ${extensionStandardSchema.$defs.resourceKey.maxLength}`,
    ];
    const parameter = (value: unknown) => {
      values.push(value);
      return `$${values.length}`;
    };
    if (query.keys) where.push(`key = ANY(${parameter(query.keys)}::text[])`);
    if (query.after) where.push(`key COLLATE "C" > ${parameter(query.after)} COLLATE "C"`);
    if (query.search) {
      const search = parameter(`%${query.search.replace(/[\\%_]/g, "\\$&")}%`);
      where.push(`(key ILIKE ${search} ESCAPE '\\' OR label ILIKE ${search} ESCAPE '\\')`);
    }
    const limit = parameter(query.limit);
    // Pages hold places too — NPCs (Sprint 154b), Regions and points (Sprint 155b): their rows join the
    // stored ones as direct sources, keyed alike, as capture projects them.
    const pages = parameter(JSON.stringify(await this.pagePlacements(compositionId, kind, manager, withBody)));
    const rows: Array<SpatialExtensionSource & { identityCount: string }> = await manager.query(
      `
      WITH direct AS (
        SELECT placement.key, placement.label, placement.schema_version, placement.body
        FROM placements placement
        WHERE placement.tenant_id = $1 AND placement.composition_id = $2 AND placement.kind = $3 AND $3 <> 'npc'
          AND placement.deleted_at IS NULL
        UNION ALL
        SELECT page.key, page.label, page.schema_version, page.body
        FROM jsonb_to_recordset(${pages}::jsonb) AS page(key text, label text, schema_version int, body jsonb)
      ), sources AS (
        SELECT CASE WHEN $3 = 'region' THEN 'direct:placement/' || direct.key
          WHEN $3 = 'npc' THEN COALESCE(direct.body ->> 'key', 'direct:placement/' || direct.key)
          ELSE direct.body ->> 'key' END AS key, direct.label, 'direct' AS origin, direct.body
        FROM direct WHERE direct.schema_version::text = $4
        UNION ALL
        SELECT CASE WHEN $3 = 'region' THEN 'scenario:' || version.content_hash || ':' || version.version || '/' || (resource ->> 'key') WHEN $3 = 'npc' THEN COALESCE(resource -> 'body' ->> 'key', 'scenario:' || version.content_hash || ':' || version.version || '/' || (resource ->> 'key')) ELSE resource -> 'body' ->> 'key' END AS key,
          LEFT(COALESCE(NULLIF(resource -> 'labels' ->> 'it', ''), NULLIF(resource -> 'body' ->> 'label', ''), 'Scenario element'), 160) AS label,
          'scenario' AS origin, resource -> 'body' AS body
        FROM composition_scenario_refs ref
        JOIN scenario_versions version ON version.id = ref.scenario_version_id AND version.tenant_id = ref.tenant_id
        CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(version.manifest -> 'resources') = 'array'
          THEN version.manifest -> 'resources' ELSE '[]'::jsonb END) resource
        WHERE ref.tenant_id = $1 AND ref.composition_id = $2 AND resource ->> 'kind' = $5 AND resource ->> 'schemaVersion' = $4
          AND ($3 <> 'npc' OR resource -> 'body' ? 'definitionKey')
      ), counted AS (SELECT *, COUNT(*) OVER (PARTITION BY key) AS "identityCount" FROM sources)
      SELECT key, label, "identityCount"${withBody ? ", origin, body" : ""} FROM counted
      WHERE ${where.join(" AND ")} ORDER BY key COLLATE "C" LIMIT ${limit}`,
      values,
    );
    if (rows.some((row) => Number(row.identityCount) > 1))
      throw new UnprocessableEntityException("Spatial resource identities must be unique within this server.");
    return rows.map(({ identityCount, ...row }) => {
      void identityCount;
      return row;
    });
  }

  /**
   * The rows of `kind` the composition's pages project, admitted and written as capture does, at their
   * kind's current version: NPC pages' placements, and place pages' Regions and points. Share-locked
   * with the book when a freeze reads them.
   */
  private async pagePlacements(compositionId: string, kind: SpatialKind, manager: EntityManager, lock: boolean) {
    const tenantId = this.tenantCtx.requireTenantId();
    const rows =
      kind === "npc"
        ? (await projectedNpcPages(manager, tenantId, compositionId, lock)).placements
        : (await projectedPlacePages(manager, this.kinds, this.modules, tenantId, compositionId, lock)).rows.filter(
            (row) => row.kind === kind,
          );
    const schema_version = this.kinds.schemaVersionOf(kind);
    return rows.map(({ key, label, body }) => ({ key, label, schema_version, body }));
  }
}
