import { Injectable, Logger } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import {
  PLUGIN_EXACT_TARGETS,
  type BedrockAdminLane,
  type BedrockAdminSet,
  type BedrockPromotionRule,
  type BedrockRuntimeStatus,
} from "@apeyron-engineering/shared-types";
import { BedrockProviderSetRepository } from "engine/modules/core/database/repositories/bedrock-provider-set.repository.ts";
import type { BedrockCertification } from "engine/modules/core/ports/bedrock-provider-sets.ts";
import { BedrockUpstreamArtifactRepository } from "engine/modules/core/database/repositories/bedrock-upstream-artifact.repository.ts";
import {
  BedrockSetObservationRepository,
  type BedrockObservationCounts,
} from "engine/modules/core/database/repositories/bedrock-set-observation.repository.ts";
import { setMemberIds } from "engine/modules/core/domain/bedrock/bedrock-set-members.ts";
import {
  BEDROCK_LANE_PIN_CHANGED,
  BEDROCK_PROVIDER_SET_BLOCKED,
  BEDROCK_PROVIDER_SET_CERTIFIED,
  type BedrockLanePinChangedEvent,
  type BedrockProviderSetBlockedEvent,
  type BedrockProviderSetCertifiedEvent,
} from "engine/modules/core/events/bedrock.events.ts";

/** Failed servers (healthy on their previous Set) that block a Set outright… */
const ROLLBACK_MIN_FAILURES = 3;
/** …or this share of the servers that reported on it (ADR-0147 §5)… */
const ROLLBACK_SHARE = 0.2;
/** …once at least this many reported: on a small lane one server's local trouble is not a share. */
const ROLLBACK_SHARE_MIN_REPORTERS = 5;

const ZERO_COUNTS: BedrockObservationCounts = { reported: 0, healthy: 0, failed: 0, failedAfterHealthy: 0 };

/**
 * The life of a certified Set after the sync pass (ADR-0147 §5, Sprint 194.5): the evidence the
 * heartbeats carry, the automatic rollback it triggers, and the platform owner's block and pin.
 * Every transition goes through `BedrockProviderSetRepository`, which locks the rows it moves, and
 * is announced after commit so the plan push (194.3) reaches the lane's servers. Stateless: the
 * dedupe of a steady heartbeat is the observation upsert's own `WHERE`, not a replica's memory.
 */
@Injectable()
export class BedrockRolloutService {
  private readonly logger = new Logger(BedrockRolloutService.name);

  constructor(
    private readonly sets: BedrockProviderSetRepository,
    private readonly artifacts: BedrockUpstreamArtifactRepository,
    private readonly observations: BedrockSetObservationRepository,
    private readonly events: EventEmitter2,
  ) {}

  /**
   * One server's live Bedrock status. Rollback evidence is "Geyser failed": `geyserEnabled` false
   * while a Set is reported. A `degraded` status with Geyser running (an operator's config, an
   * adopted ViaVersion's block list) is the operator's to fix and counts as healthy here. Only a
   * row that actually changed re-checks the threshold.
   */
  async recordStatus(serverId: string, status: BedrockRuntimeStatus): Promise<void> {
    if (!status.setId) return;
    const outcome = status.geyserEnabled ? "healthy" : "failed";
    const changed = await this.observations.record({ serverId, setId: status.setId, outcome });
    if (changed && outcome === "failed") await this.evaluateRollback(status.setId);
  }

  /**
   * Blocks the certified Set once its evidence reaches the threshold; idempotent. Never strands a
   * lane: with no earlier Set to fall back to, nothing is blocked (the owner sees the evidence on
   * the admin page and decides).
   */
  async evaluateRollback(setId: string): Promise<boolean> {
    const set = await this.sets.findById(setId);
    if (!set || set.state !== "certified") return false;
    const counts = (await this.observations.countsFor([setId])).get(setId) ?? ZERO_COUNTS;
    const evidence = counts.failedAfterHealthy;
    if (evidence === 0) return false;
    const shareApplies =
      counts.reported >= ROLLBACK_SHARE_MIN_REPORTERS && evidence >= ROLLBACK_SHARE * counts.reported;
    if (evidence < ROLLBACK_MIN_FAILURES && !shareApplies) return false;
    const reason = `rollback: ${evidence} of ${counts.reported} server(s) failed after moving to it`;
    const outcome = await this.blockSet(setId, reason, "rollback");
    if (outcome === "blocked") this.logger.warn(`Bedrock Set ${set.seq} on ${set.lane} rolled back — ${reason}`);
    if (outcome === "no-predecessor") {
      this.logger.warn(
        `Bedrock Set ${set.seq} on ${set.lane} meets the rollback threshold (${reason}) but has no earlier Set; left certified`,
      );
    }
    return outcome === "blocked";
  }

  async list(): Promise<BedrockAdminLane[]> {
    const all = await this.sets.listAll();
    const artifacts = await this.artifacts.findByIds(all.flatMap(setMemberIds));
    const counts = await this.observations.countsFor(all.map((set) => set.id));
    return PLUGIN_EXACT_TARGETS.map((target) => {
      const sets = all
        .filter((set) => set.lane === target.name)
        .map((set): BedrockAdminSet => ({
          id: set.id,
          seq: set.seq,
          state: set.state,
          adapter: set.adapter,
          members: setMemberIds(set).flatMap((id) => {
            const artifact = artifacts.get(id);
            return artifact
              ? [{ project: artifact.project, version: artifact.upstreamVersion, build: artifact.upstreamBuild }]
              : [];
          }),
          geyserJavaVersion: set.geyserJavaVersion,
          bedrockVersions: set.bedrockVersions,
          viaBlockVersions: set.viaBlockVersions,
          promotionRule: set.promotionRule,
          promotedAt: set.promotedAt?.toISOString() ?? null,
          heldReason: set.heldReason,
          blockedReason: set.blockedReason,
          pinned: set.pinned,
          observations: counts.get(set.id) ?? ZERO_COUNTS,
        }));
      return {
        lane: target.name,
        minecraftVersion: target.minecraftVersion,
        pinned: sets.some((set) => set.pinned),
        sets,
      };
    });
  }

  /**
   * The owner's block: blocking the certified Set certifies the previous one (rule `admin`). With
   * no previous Set it still goes through — an explicit choice the admin page warns about.
   */
  async block(setId: string): Promise<void> {
    await this.blockSet(setId, "blocked by the platform owner", "admin");
  }

  /** Pins the lane: the plan serves this Set from now on, and the lane's servers are pushed. */
  async pin(lane: string, setId: string): Promise<void> {
    if (await this.sets.pin(lane, setId)) this.announcePin(lane, setId);
  }

  /** Unpins the lane: it serves its certified Set again, and the lane's servers are pushed. */
  async unpin(lane: string): Promise<boolean> {
    const removed = await this.sets.unpin(lane);
    if (removed) this.announcePin(lane, null);
    return removed;
  }

  private async blockSet(
    setId: string,
    reason: string,
    rule: "rollback" | "admin",
  ): Promise<"blocked" | "already-blocked" | "no-predecessor"> {
    const result = await this.sets.block(setId, reason, rule);
    if (result.outcome !== "blocked") return result.outcome;
    this.events.emit(BEDROCK_PROVIDER_SET_BLOCKED, {
      lane: result.blocked.lane,
      setId: result.blocked.id,
      reason,
      recertifiedSetId: result.recertified?.set.id ?? null,
    } satisfies BedrockProviderSetBlockedEvent);
    if (result.recertified) this.announceCertified(result.recertified, rule);
    return "blocked";
  }

  private announceCertified(certification: BedrockCertification, rule: BedrockPromotionRule): void {
    this.events.emit(BEDROCK_PROVIDER_SET_CERTIFIED, {
      lane: certification.set.lane,
      setId: certification.set.id,
      seq: certification.set.seq,
      rule,
      supersededSetId: certification.supersededSetId,
    } satisfies BedrockProviderSetCertifiedEvent);
  }

  private announcePin(lane: string, pinnedSetId: string | null): void {
    this.events.emit(BEDROCK_LANE_PIN_CHANGED, { lane, pinnedSetId } satisfies BedrockLanePinChangedEvent);
  }
}
