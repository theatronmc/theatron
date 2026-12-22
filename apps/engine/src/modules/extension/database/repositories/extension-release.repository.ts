import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, Repository, type EntityManager } from "typeorm";
import type { ExtensionEntry, ExtensionNodeSummary } from "@apeyron-engineering/shared-types/extensions";
import { ExtensionRelease } from "engine/modules/extension/database/entities/extension-release.entity.ts";
import { type AdmittedRelease, FIRST_PARTY_PUBLISHER } from "engine/modules/extension/domain/first-party-releases.ts";
import { NODE_CATALOG_PAGE_SIZE } from "engine/modules/extension/domain/local-node-catalog.ts";

@Injectable()
export class ExtensionReleaseRepository extends Repository<ExtensionRelease> {
  constructor(data: DataSource) {
    super(ExtensionRelease, data.createEntityManager());
  }

  /** What every server may install: first-party releases that have not been withdrawn. */
  private visibleQuery(manager = this.manager) {
    return manager
      .getRepository(ExtensionRelease)
      .createQueryBuilder("release")
      .where("release.release_envelope->'provenance'->>'publisher' = :publisher AND release.withdrawnAt IS NULL", {
        publisher: FIRST_PARTY_PUBLISHER,
      });
  }

  async findVisible(id: string) {
    const row = await this.visibleQuery().andWhere("release.id = :id", { id }).getOne();
    if (!row) throw new NotFoundException("Extension release not found");
    return row;
  }

  async findVisibleExact(extensionId: string, version: string, target: string) {
    const row = await this.visibleQuery()
      .andWhere("release.extensionId = :extensionId AND release.version = :version AND release.target = :target", {
        extensionId,
        version,
        target,
      })
      .getOne();
    if (!row) throw new NotFoundException("Required extension release is unavailable");
    return row;
  }

  /** Which of `extensionIds` name a release every server may install. */
  async visibleExtensionIds(extensionIds: string[], manager = this.manager): Promise<Set<string>> {
    if (!extensionIds.length) return new Set();
    const rows = await this.visibleQuery(manager)
      .select(["release.extensionId"])
      .andWhere("release.extensionId IN (:...extensionIds)", { extensionIds })
      .getMany();
    return new Set(rows.map((row) => row.extensionId));
  }

  async lockVisibleForInstallation(manager: EntityManager, ids: string[]) {
    if (!ids.length) return;
    const rows = await this.visibleQuery(manager)
      .select(["release.id"])
      .andWhere("release.id IN (:...ids)", { ids })
      .orderBy("release.id", "ASC")
      .setLock("pessimistic_read", undefined, ["release"])
      .getMany();
    if (rows.length !== ids.length) throw new NotFoundException("An extension release is no longer available");
  }

  async entriesInSelection(manager: EntityManager, ids: string[], entryIds: string[]) {
    if (!ids.length || !entryIds.length) return [];
    return this.visibleQuery(manager)
      .andWhere("release.id IN (:...ids)", { ids })
      .select("release.id", "releaseId")
      .addSelect("release.extensionId", "extensionId")
      .addSelect("release.artifactSha256", "artifactSha256")
      .addSelect("release.version", "version")
      .addSelect("release.release_envelope->>'manifestSha256'", "manifestSha256")
      .addSelect(
        "COALESCE((SELECT jsonb_agg(entry) FROM jsonb_array_elements(release.manifest->'entries') entry WHERE entry->>'id' IN (:...entryIds)), '[]'::jsonb)",
        "entries",
      )
      .setParameter("entryIds", entryIds)
      .getRawMany<{
        releaseId: string;
        extensionId: string;
        version: string;
        artifactSha256: string;
        manifestSha256: string;
        entries: ExtensionEntry[];
      }>();
  }

  async nodeSummariesInSelection(manager: EntityManager, ids: string[], cursor?: string) {
    if (!ids.length) return { entries: [], nextCursor: null, overflow: null };
    // Expand only the selected releases' manifests, never the whole catalogue.
    const visible = this.visibleQuery(manager)
      .select(["release.id", "release.title", "release.version", "release.manifest"])
      .andWhere("release.id IN (:...ids)", { ids });
    const [sql, parameters] = visible.getQueryAndParameters();
    const rows: ExtensionNodeSummary[] = await manager.query(
      `
      SELECT node->>'id' AS "entryId", (node->>'revision')::integer AS revision,
        node->>'family' AS family, node->'scopes' AS scopes,
        node->'presentation'->>'label' AS label, node->'presentation'->>'description' AS description,
        selected.release_id AS "releaseId", 'first-party' AS origin, selected.release_title AS "extensionTitle",
        selected.release_version AS "extensionVersion"
      FROM (${sql}) selected CROSS JOIN LATERAL jsonb_array_elements(selected.release_manifest->'entries') node
      WHERE ($${parameters.length + 1}::text IS NULL OR (node->>'id') COLLATE "C" > $${parameters.length + 1}::text COLLATE "C")
      ORDER BY (node->>'id') COLLATE "C" LIMIT $${parameters.length + 2}`,
      [...parameters, cursor ?? null, NODE_CATALOG_PAGE_SIZE + 1],
    );
    return {
      entries: rows.slice(0, NODE_CATALOG_PAGE_SIZE),
      nextCursor: rows.length > NODE_CATALOG_PAGE_SIZE ? (rows[NODE_CATALOG_PAGE_SIZE - 1]?.entryId ?? null) : null,
      overflow: rows[NODE_CATALOG_PAGE_SIZE] ?? null,
    };
  }

  async artifactForDelivery(manager: EntityManager, id: string) {
    const row = await this.visibleQuery(manager)
      .addSelect("release.artifactKey")
      .andWhere("release.id = :id", { id })
      .getOne();
    if (!row) throw new NotFoundException("Requested artifact not found");
    return row;
  }

  async allVisible(ids: string[], manager = this.manager) {
    if (!ids.length) return true;
    return (await this.visibleQuery(manager).andWhere("release.id IN (:...ids)", { ids }).getCount()) === ids.length;
  }

  /** Every visible release for the given targets, with no tenant frame: what the platform catalogue derives from. */
  publicForTargets(targets: readonly string[]) {
    if (!targets.length) return Promise.resolve([]);
    return this.visibleQuery()
      .select(["release.id", "release.extensionId", "release.version", "release.target", "release.manifest"])
      .andWhere("release.target IN (:...targets)", { targets })
      .orderBy("release.extensionId", "ASC")
      .addOrderBy("release.version", "ASC")
      .getMany();
  }

  /** Visible releases for one target built for one runtime ABI, every version; the caller picks. */
  firstPartyForTarget(target: string, runtimeAbi: number) {
    return this.visibleQuery()
      .select(["release.id", "release.extensionId", "release.version", "release.manifest"])
      .andWhere("release.target = :target AND release.runtimeAbi = :runtimeAbi", { target, runtimeAbi })
      .orderBy("release.id", "ASC")
      .getMany();
  }

  /** Whether any of these releases (withdrawn ones included: a lock still pins them) was built for another runtime ABI. */
  async anyBuiltForOtherAbi(ids: string[], runtimeAbi: number) {
    if (!ids.length) return false;
    return (
      (await this.createQueryBuilder("release")
        .where("release.id IN (:...ids) AND release.runtimeAbi <> :runtimeAbi", { ids, runtimeAbi })
        .getCount()) > 0
    );
  }

  private async existingIdentity(manager: EntityManager, input: AdmittedRelease) {
    await manager.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      `${input.extensionId}@${input.version}/${input.target}`,
    ]);
    return manager
      .getRepository(ExtensionRelease)
      .findOneBy({ extensionId: input.extensionId, version: input.version, target: input.target });
  }

  /**
   * The release pipeline re-publishes every package on every tag, each time with a new source
   * revision in its envelope. Identical bytes are the release already admitted; different bytes
   * under an admitted version are refused so a changed package must bump its version.
   */
  admitFirstParty(input: AdmittedRelease) {
    return this.manager.transaction(async (manager) => {
      const existing = await this.existingIdentity(manager, input);
      if (!existing) {
        const repo = manager.getRepository(ExtensionRelease);
        return repo.save(repo.create({ ...input, withdrawnAt: null }));
      }
      if (
        existing.withdrawnAt ||
        existing.artifactSha256 !== input.artifactSha256 ||
        existing.releaseEnvelope.manifestSha256 !== input.releaseEnvelope.manifestSha256
      )
        throw new ConflictException(
          `${input.extensionId}@${input.version} is already admitted with different bytes; bump its version`,
        );
      return existing;
    });
  }
}
