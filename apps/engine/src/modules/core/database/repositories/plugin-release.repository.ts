import { Injectable } from "@nestjs/common";
import { DataSource, In, IsNull, Not, Repository } from "typeorm";
import { PluginRelease } from "engine/modules/core/database/entities/plugin-release.entity.ts";
import { PluginReleaseTarget } from "engine/modules/core/database/entities/plugin-release-target.entity.ts";
import { GATEWAY_PROTOCOL_VERSION, type ReleaseChannel } from "@apeyron-engineering/shared-types";

const MAX_PLATFORM_VERSION_GROUPS = 5;

/** `latest_candidates`: the newest certified release per Minecraft version for the current protocol. Binds $1. */
const LATEST_COMPATIBLE_CTES = `compatible_candidates AS (
        SELECT release.version,
               target.target,
               target.minecraft_version,
               ROW_NUMBER() OVER (
                 PARTITION BY target.minecraft_version
                 ORDER BY theatron_semver_key(release.version) DESC, target.id DESC
               ) AS position
        FROM plugin_release_targets target
        INNER JOIN plugin_releases release ON release.id = target.release_id
        WHERE target.withdrawn_at IS NULL
          AND release.channel = 'release'
          AND release.min_protocol <= $1
          AND release.max_protocol >= $1
          AND theatron_semver_key(release.version) IS NOT NULL
      ), latest_candidates AS (
        SELECT version, target, minecraft_version
        FROM compatible_candidates
        WHERE position = 1
      )`;

/** True when the installation trails the latest certified build, or is on it with a different target. */
const OUTDATED_PREDICATE = `(
                 theatron_semver_key(latest.version) > theatron_semver_key(installation.version)
                 OR (
                   theatron_semver_key(latest.version) = theatron_semver_key(installation.version)
                   AND latest.target <> installation.target
                 )
               )`;

/** The servers the fleet rule can judge: active, linked, with a known plugin build and Minecraft version. */
const CLASSIFIABLE_SERVER = `server.deleted_at IS NULL
          AND server.active
          AND server.last_seen_at IS NOT NULL
          AND server.plugin_version IS NOT NULL
          AND server.plugin_target IS NOT NULL
          AND COALESCE(server.minecraft_version, server.declared_minecraft_version) IS NOT NULL
          AND theatron_semver_key(server.plugin_version) IS NOT NULL`;

/**
 * Every workspace reads the same release catalog. Only the release pipeline writes to it.
 *
 * General catalog resolution returns candidates for application-level SemVer ordering.
 * The overview's fleet aggregation stays set-wise and bounded through the immutable
 * `theatron_semver_key` database function.
 */
@Injectable()
export class PluginReleaseRepository extends Repository<PluginRelease> {
  private readonly dataSource: DataSource;

  constructor(dataSource: DataSource) {
    super(PluginRelease, dataSource.createEntityManager());
    this.dataSource = dataSource;
  }

  findByVersionChannel(version: string, channel: ReleaseChannel): Promise<PluginRelease | null> {
    return this.findOne({ where: { version, channel }, relations: { targets: true } });
  }

  /**
   * Live targets in `channel` for the exact `minecraftVersion` whose
   * `[minProtocol, maxProtocol]` window contains `protocol`. Returned UNSORTED — the caller
   * SemVer-sorts. Target withdrawal and exact Minecraft identity are filtered in SQL.
   */
  findCompatibleCandidates(params: {
    minecraftVersion: string;
    channel: ReleaseChannel;
    protocol: number;
  }): Promise<PluginReleaseTarget[]> {
    return this.dataSource
      .getRepository(PluginReleaseTarget)
      .createQueryBuilder("target")
      .innerJoinAndSelect("target.release", "release")
      .leftJoinAndSelect("release.targets", "releaseTargets")
      .where("release.channel = :channel", { channel: params.channel })
      .andWhere("target.withdrawnAt IS NULL")
      .andWhere("target.minecraftVersion = :minecraftVersion", {
        minecraftVersion: params.minecraftVersion,
      })
      .andWhere("release.minProtocol <= :p AND release.maxProtocol >= :p", {
        p: params.protocol,
      })
      .getMany();
  }

  /**
   * The distinct MC versions across LIVE `release`-channel builds — the create-server
   * select's data source. Deduped in-process (a handful of rows) rather than with a
   * `jsonb_array_elements` unnest, and the caller sorts them.
   */
  async findReleaseMinecraftVersions(): Promise<string[]> {
    const rows = await this.dataSource.getRepository(PluginReleaseTarget).find({
      where: { withdrawnAt: IsNull(), release: { channel: "release" } },
      select: { minecraftVersion: true },
      relations: { release: true },
    });
    return [...new Set(rows.map((target) => target.minecraftVersion))];
  }

  /**
   * One page of the versions the download page lists — those with at least one LIVE build — newest
   * SemVer first (`theatron_semver_key`), filtered in SQL by channel and by a fragment of the plugin
   * version or of a live build's Minecraft version. Each release comes with ALL its targets; the
   * caller drops the withdrawn ones.
   */
  async liveVersionPage(query: {
    search?: string;
    channel?: ReleaseChannel;
    limit: number;
    offset: number;
  }): Promise<{ releases: PluginRelease[]; total: number }> {
    const params = [query.channel ?? null, query.search ? `%${query.search}%` : null];
    const liveTarget = (extra: string) => `EXISTS (
      SELECT 1 FROM "plugin_release_targets" t
       WHERE t."release_id" = r."id" AND t."withdrawn_at" IS NULL${extra})`;
    const liveTargetForMinecraftVersion = liveTarget(` AND t."minecraft_version" ILIKE $2`);
    const where = `($1::varchar IS NULL OR r."channel" = $1) AND ${liveTarget("")}
      AND ($2::text IS NULL OR r."version" ILIKE $2 OR ${liveTargetForMinecraftVersion})`;
    const [counted] = await this.query<Array<{ total: number }>>(
      `SELECT count(*)::int AS "total" FROM "plugin_releases" r WHERE ${where}`,
      params,
    );
    const rows = await this.query<Array<{ id: string }>>(
      `SELECT r."id" FROM "plugin_releases" r WHERE ${where}
        ORDER BY theatron_semver_key(r."version") DESC NULLS LAST, r."id" LIMIT $3 OFFSET $4`,
      [...params, query.limit, query.offset],
    );
    const found = rows.length
      ? await this.find({ where: { id: In(rows.map((row) => row.id)) }, relations: { targets: true } })
      : [];
    const byId = new Map(found.map((release) => [release.id, release]));
    return { releases: rows.map((row) => byId.get(row.id)!), total: counted?.total ?? 0 };
  }

  /**
   * Every live target across all channels — the fleet download page's source. Returned
   * UNSORTED; the service SemVer-sorts (a SQL `ORDER BY version` would put `0.3.10` before `0.3.9`).
   */
  findLiveTargets(): Promise<PluginReleaseTarget[]> {
    return this.dataSource.getRepository(PluginReleaseTarget).find({
      where: { withdrawnAt: IsNull() },
      relations: { release: true },
    });
  }

  launcherTargets(): Promise<Array<{ minecraftVersion: string; pluginVersion: string }>> {
    return this.dataSource.query(
      `
      SELECT DISTINCT ON (target.minecraft_version)
             target.minecraft_version AS "minecraftVersion", release.version AS "pluginVersion"
      FROM plugin_release_targets target
      JOIN plugin_releases release ON release.id = target.release_id
      WHERE target.withdrawn_at IS NULL
        AND target.certification_kind = 'verified'
        AND release.channel = 'release'
        AND $1 BETWEEN release.min_protocol AND release.max_protocol
        AND theatron_semver_key(release.version) IS NOT NULL
      ORDER BY target.minecraft_version, theatron_semver_key(release.version) DESC, target.id DESC
    `,
      [GATEWAY_PROTOCOL_VERSION],
    );
  }

  async fleetHealth(): Promise<{
    knownFleet: number;
    outdated: number;
    versions: Array<{ version: string; count: number }>;
  }> {
    const [row] = await this.dataSource.query<
      Array<{
        knownFleet: number;
        outdated: number;
        versions: Array<{ version: string; count: number }>;
      }>
    >(
      `
      WITH ${LATEST_COMPATIBLE_CTES}, installations AS (
        SELECT server.plugin_version AS version,
               server.plugin_target AS target,
               COALESCE(server.minecraft_version, server.declared_minecraft_version) AS minecraft_version,
               COUNT(*)::int AS count
        FROM servers server
        WHERE ${CLASSIFIABLE_SERVER}
        GROUP BY 1, 2, 3
      ), classified AS (
        SELECT installation.version,
               installation.count,
               ${OUTDATED_PREDICATE} AS outdated
        FROM installations installation
        INNER JOIN latest_candidates latest
          ON latest.minecraft_version = installation.minecraft_version
      ), fleet AS (
        SELECT COALESCE(SUM(count), 0)::int AS known_fleet,
               COALESCE(SUM(count) FILTER (WHERE outdated), 0)::int AS outdated
        FROM classified
      ), version_counts AS (
        SELECT version, SUM(count)::int AS count
        FROM classified
        GROUP BY version
      ), ranked_versions AS (
        SELECT version,
               count,
               ROW_NUMBER() OVER (
                 ORDER BY count DESC, theatron_semver_key(version) DESC, version DESC
               ) AS position
        FROM version_counts
      ), visible_versions AS (
        SELECT version, count, position
        FROM ranked_versions
        WHERE position <= $2
        UNION ALL
        SELECT 'Other', SUM(count)::int, $2 + 1
        FROM ranked_versions
        WHERE position > $2
        HAVING SUM(count) > 0
      )
      SELECT fleet.known_fleet AS "knownFleet",
             fleet.outdated,
             COALESCE(
               (SELECT jsonb_agg(
                 jsonb_build_object('version', version, 'count', count)
                 ORDER BY position
               ) FROM visible_versions),
               '[]'::jsonb
             ) AS versions
      FROM fleet
    `,
      [GATEWAY_PROTOCOL_VERSION, MAX_PLATFORM_VERSION_GROUPS],
    );
    return {
      knownFleet: Number(row?.knownFleet ?? 0),
      outdated: Number(row?.outdated ?? 0),
      versions: (row?.versions ?? []).map((item) => ({ ...item, count: Number(item.count) })),
    };
  }

  /** The subset of `serverIds` that {@link fleetHealth} counts as outdated — one rule, two readers. */
  async outdatedServerIds(serverIds: string[]): Promise<Set<string>> {
    if (serverIds.length === 0) return new Set();
    const rows = await this.dataSource.query<Array<{ id: string }>>(
      `
      WITH ${LATEST_COMPATIBLE_CTES}
      SELECT server.id
      FROM servers server
      INNER JOIN latest_candidates latest
        ON latest.minecraft_version = COALESCE(server.minecraft_version, server.declared_minecraft_version)
      CROSS JOIN LATERAL (SELECT server.plugin_version AS version, server.plugin_target AS target) installation
      WHERE server.id = ANY($2::uuid[])
        AND ${CLASSIFIABLE_SERVER}
        AND ${OUTDATED_PREDICATE}
    `,
      [GATEWAY_PROTOCOL_VERSION, serverIds],
    );
    return new Set(rows.map((row) => row.id));
  }

  /** The operator listing: every logical row including withdrawn targets and prereleases. */
  findAllPaged(limit: number, offset: number): Promise<[PluginRelease[], number]> {
    return this.findAndCount({
      order: { releasedAt: "DESC" },
      take: limit,
      skip: offset,
      relations: { targets: true },
    });
  }

  async insertAtomic(
    release: PluginRelease,
    targets: PluginReleaseTarget[],
  ): Promise<{ release: PluginRelease; inserted: boolean }> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
        `plugin-release:${release.channel}:${release.version}`,
      ]);
      const existing = await manager.getRepository(PluginRelease).findOne({
        where: { version: release.version, channel: release.channel },
        relations: { targets: true },
      });
      if (existing) return { release: existing, inserted: false };

      const saved = await manager.getRepository(PluginRelease).save(release);
      for (const target of targets) target.releaseId = saved.id;
      saved.targets = await manager.getRepository(PluginReleaseTarget).save(targets);
      return { release: saved, inserted: true };
    });
  }

  findTargetById(id: string): Promise<PluginReleaseTarget | null> {
    return this.dataSource.getRepository(PluginReleaseTarget).findOne({
      where: { id },
      relations: { release: true },
    });
  }

  saveTarget(target: PluginReleaseTarget): Promise<PluginReleaseTarget> {
    return this.dataSource.getRepository(PluginReleaseTarget).save(target);
  }

  async reactivateTargets(releaseId: string): Promise<number> {
    const result = await this.dataSource
      .getRepository(PluginReleaseTarget)
      .update({ releaseId, withdrawnAt: Not(IsNull()) }, { withdrawnAt: null });
    return result.affected ?? 0;
  }
}
