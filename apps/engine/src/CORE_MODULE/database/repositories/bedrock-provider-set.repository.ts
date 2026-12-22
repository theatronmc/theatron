import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, In, IsNull, LessThan, Not, Repository, type EntityManager } from "typeorm";
import type { BedrockPromotionRule } from "@apeyron-engineering/shared-types";
import { BedrockProviderSet } from "../entities/bedrock-provider-set.entity.ts";
import type { BedrockSetMemberIds } from "../../domain/bedrock/bedrock-set-members.ts";

/** What makes two Sets the same Set on a lane. */
export interface BedrockSetMembers extends BedrockSetMemberIds {
  lane: string;
}

export interface NewBedrockCandidate extends BedrockSetMembers {
  geyserJavaVersion: string;
  bedrockVersions: string[];
  bedrockProtocol: number;
  viaBlockVersions: string[] | null;
  heldReason: string | null;
}

/** A certification a transition caused, so the caller can announce it after commit. */
export interface BedrockCertification {
  set: BedrockProviderSet;
  supersededSetId: string | null;
}

export type BedrockBlockResult =
  | { outcome: "blocked"; blocked: BedrockProviderSet; recertified: BedrockCertification | null }
  | { outcome: "already-blocked" }
  | { outcome: "no-predecessor" };

/**
 * The Bedrock Provider Sets (ADR-0147 §2). Platform catalog, no tenant. It wraps TypeORM's
 * repository instead of extending it: a Set is append-only except for `state`, `promoted_at`,
 * `promotion_rule`, `blocked_reason` and `pinned`, and the named transitions below are the only
 * writes a caller can reach. Every transition locks the rows it reads, so two callers (a sync pass,
 * a rollback, an owner's click) serialize on the lane and each sees the other's result.
 */
@Injectable()
export class BedrockProviderSetRepository {
  private readonly repo: Repository<BedrockProviderSet>;

  constructor(private readonly dataSource: DataSource) {
    this.repo = dataSource.getRepository(BedrockProviderSet);
  }

  findById(id: string): Promise<BedrockProviderSet | null> {
    return this.repo.findOne({ where: { id } });
  }

  listAll(): Promise<BedrockProviderSet[]> {
    return this.repo.find({ order: { lane: "ASC", seq: "DESC" } });
  }

  currentCertified(lane: string): Promise<BedrockProviderSet | null> {
    return this.repo.findOne({ where: { lane, state: "certified" } });
  }

  /**
   * The Set each lane serves (ADR-0147 §3, §5): its pinned Set when the lane is pinned, else its
   * certified Set. A blocked Set is never served, pinned or not.
   */
  async servedForLanes(lanes: string[]): Promise<Map<string, BedrockProviderSet>> {
    if (lanes.length === 0) return new Map();
    const rows = await this.repo.find({
      where: [
        { lane: In(lanes), state: "certified" },
        { lane: In(lanes), pinned: true, state: Not("blocked") },
      ],
    });
    const served = new Map<string, BedrockProviderSet>();
    for (const row of rows) {
      if (row.pinned || !served.has(row.lane)) served.set(row.lane, row);
    }
    return served;
  }

  /**
   * The Set this server last reported running on `lane`, unless it has been blocked since: what a
   * server keeps while its lane has nothing to serve (ADR-0147 §3).
   */
  async lastRunningFor(serverId: string, lane: string): Promise<BedrockProviderSet | null> {
    const rows = (await this.dataSource.query(
      `SELECT s."id" FROM "bedrock_set_observations" o
         JOIN "bedrock_provider_sets" s ON s."id" = o."set_id"
        WHERE o."server_id" = $1 AND s."lane" = $2
        ORDER BY o."reported_at" DESC LIMIT 1`,
      [serverId, lane],
    )) as Array<{ id: string }>;
    if (rows.length === 0) return null;
    const set = await this.findById(rows[0].id);
    return set && set.state !== "blocked" ? set : null;
  }

  /** The lane's newest Set in any state: what a lane without a certified Set is waiting on. */
  latestForLane(lane: string): Promise<BedrockProviderSet | null> {
    return this.repo.findOne({ where: { lane }, order: { seq: "DESC" } });
  }

  async isLanePinned(lane: string): Promise<boolean> {
    return this.repo.exists({ where: { lane, pinned: true } });
  }

  findByMembers(members: BedrockSetMembers): Promise<BedrockProviderSet | null> {
    return this.repo.findOne({
      where: {
        lane: members.lane,
        geyserArtifactId: members.geyserArtifactId,
        floodgateArtifactId: members.floodgateArtifactId,
        adapter: members.adapter ?? IsNull(),
        viaversionArtifactId: members.viaversionArtifactId ?? IsNull(),
        viabackwardsArtifactId: members.viabackwardsArtifactId ?? IsNull(),
      },
    });
  }

  /**
   * Records `candidate` as the lane's next Set, or returns the row already recorded for the same
   * members. `seq` is taken in the same statement; `ON CONFLICT DO NOTHING` covers both the member
   * index and a `seq` taken concurrently, and the re-read returns whichever row won.
   */
  async recordCandidate(candidate: NewBedrockCandidate): Promise<BedrockProviderSet> {
    const existing = await this.findByMembers(candidate);
    if (existing) return existing;
    await this.dataSource.query(
      `INSERT INTO "bedrock_provider_sets" (
         "lane", "seq", "geyser_artifact_id", "floodgate_artifact_id", "adapter", "viaversion_artifact_id",
         "viabackwards_artifact_id", "geyser_java_version", "bedrock_versions", "bedrock_protocol",
         "via_block_versions", "held_reason")
       SELECT $1::varchar, COALESCE(MAX("seq"), 0) + 1, $2::uuid, $3::uuid, $4::varchar, $5::uuid,
              $11::uuid, $6::varchar, $7::jsonb, $8::int, $9::jsonb, $10::text
         FROM "bedrock_provider_sets" WHERE "lane" = $1::varchar
       ON CONFLICT DO NOTHING`,
      [
        candidate.lane,
        candidate.geyserArtifactId,
        candidate.floodgateArtifactId,
        candidate.adapter,
        candidate.viaversionArtifactId,
        candidate.geyserJavaVersion,
        JSON.stringify(candidate.bedrockVersions),
        candidate.bedrockProtocol,
        candidate.viaBlockVersions ? JSON.stringify(candidate.viaBlockVersions) : null,
        candidate.heldReason,
        candidate.viabackwardsArtifactId,
      ],
    );
    const recorded = await this.findByMembers(candidate);
    if (!recorded) throw new Error(`Bedrock candidate for ${candidate.lane} was neither inserted nor found`);
    return recorded;
  }

  /**
   * Makes `candidateId` the lane's certified Set and supersedes the previous one, in one
   * transaction (the partial unique index would refuse two certified rows). Returns `null` when the
   * candidate is no longer a `candidate` — another pass certified it first — so the caller emits
   * nothing twice.
   */
  async certify(candidateId: string, rule: BedrockPromotionRule): Promise<BedrockCertification | null> {
    return this.dataSource.transaction(async (manager) => {
      const candidate = await this.lock(manager, candidateId);
      if (!candidate || candidate.state !== "candidate" || candidate.heldReason) return null;
      return this.certifyLocked(manager, candidate, rule);
    });
  }

  /**
   * Blocks a Set. When it was the lane's certified Set, the newest superseded Set before it is
   * certified again under `rule` (ADR-0147 §5). An automatic `rollback` never strands a lane: with
   * no earlier Set to fall back to it blocks nothing (`no-predecessor`). An owner's block is an
   * explicit choice and goes through, leaving the lane without a certified Set.
   */
  async block(
    setId: string,
    reason: string,
    rule: Extract<BedrockPromotionRule, "rollback" | "admin">,
  ): Promise<BedrockBlockResult> {
    return this.dataSource.transaction(async (manager) => {
      const set = await this.lock(manager, setId);
      if (!set) throw new NotFoundException("Bedrock Provider Set not found");
      if (set.state === "blocked") return { outcome: "already-blocked" };
      const previous =
        set.state === "certified"
          ? await manager.findOne(BedrockProviderSet, {
              where: { lane: set.lane, state: "superseded", seq: LessThan(set.seq) },
              order: { seq: "DESC" },
              lock: { mode: "pessimistic_write" },
            })
          : null;
      if (rule === "rollback" && !previous) return { outcome: "no-predecessor" };
      await manager.update(BedrockProviderSet, { id: set.id }, { state: "blocked", blockedReason: reason });
      const recertified = previous ? await this.certifyLocked(manager, previous, rule) : null;
      const blocked = await manager.findOneOrFail(BedrockProviderSet, { where: { id: set.id } });
      return { outcome: "blocked", blocked, recertified };
    });
  }

  /**
   * Pins the lane to `setId`: the plan serves the pinned Set instead of the certified one, and the
   * sync pass never promotes a pinned lane. Pinning certifies nothing. Only a `certified` or
   * `superseded` Set that is neither held nor blocked can be pinned. Returns whether the pin moved.
   */
  async pin(lane: string, setId: string): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const set = await this.lock(manager, setId);
      if (!set || set.lane !== lane) throw new NotFoundException("Bedrock Provider Set not found on this lane");
      if ((set.state !== "certified" && set.state !== "superseded") || set.heldReason) {
        throw new ConflictException("Only a certified or superseded Bedrock Provider Set can be pinned");
      }
      if (set.pinned) return false;
      await manager.update(BedrockProviderSet, { lane, pinned: true }, { pinned: false });
      await manager.update(BedrockProviderSet, { id: set.id }, { pinned: true });
      return true;
    });
  }

  /** Unpins the lane; it serves its certified Set again. Returns whether a pin was removed. */
  async unpin(lane: string): Promise<boolean> {
    const result = await this.repo.update({ lane, pinned: true }, { pinned: false });
    return (result.affected ?? 0) > 0;
  }

  private lock(manager: EntityManager, id: string): Promise<BedrockProviderSet | null> {
    return manager.findOne(BedrockProviderSet, { where: { id }, lock: { mode: "pessimistic_write" } });
  }

  private async certifyLocked(
    manager: EntityManager,
    set: BedrockProviderSet,
    rule: BedrockPromotionRule,
  ): Promise<BedrockCertification> {
    const previous = await manager.findOne(BedrockProviderSet, {
      where: { lane: set.lane, state: "certified" },
      lock: { mode: "pessimistic_write" },
    });
    if (previous && previous.id !== set.id) {
      await manager.update(BedrockProviderSet, { id: previous.id }, { state: "superseded" });
    }
    await manager.update(
      BedrockProviderSet,
      { id: set.id },
      { state: "certified", promotionRule: rule, promotedAt: () => "now()" },
    );
    const certified = await manager.findOneOrFail(BedrockProviderSet, { where: { id: set.id } });
    return { set: certified, supersededSetId: previous && previous.id !== set.id ? previous.id : null };
  }
}
