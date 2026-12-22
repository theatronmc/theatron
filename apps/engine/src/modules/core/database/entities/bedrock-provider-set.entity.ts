import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import type {
  BedrockPromotionRule,
  BedrockProtocolAdapter,
  BedrockProviderSetState,
} from "@apeyron-engineering/shared-types";

/**
 * One Bedrock Provider Set for one lane (ADR-0147 §2): Geyser + Floodgate, plus the Via adapter the
 * lane needs. Platform-global and append-only: only `state`, `promotedAt`, `promotionRule`,
 * `blockedReason` and `pinned` change after insert, and only through
 * `BedrockProviderSetRepository`'s named transitions. The partial unique indexes allow one
 * `certified` and one `pinned` row per lane; a (lane, member set) pair is recorded once.
 *
 * `heldReason` is set at insert on a candidate that can never be certified as it stands (its
 * adapter is missing or does not support Geyser's Java version); the same members always get the
 * same verdict, so it never changes either.
 */
@Entity("bedrock_provider_sets")
@Index("UQ_bedrock_provider_sets_lane_seq", ["lane", "seq"], { unique: true })
export class BedrockProviderSet {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  /** A `PLUGIN_EXACT_TARGETS` name, e.g. `paper-1.21.4`. */
  @Column({ type: "varchar", length: 96 })
  lane: string;

  /** Monotonic per lane; a higher number is a newer Set. */
  @Column({ type: "int" })
  seq: number;

  @Column({ type: "varchar", length: 16, default: "candidate" })
  state: BedrockProviderSetState;

  @Column({ name: "geyser_artifact_id", type: "uuid" })
  geyserArtifactId: string;

  @Column({ name: "floodgate_artifact_id", type: "uuid" })
  floodgateArtifactId: string;

  /**
   * The lane's direction from Geyser's Java version: `viaversion` (older lane) carries ViaVersion;
   * `viabackwards` (newer lane) carries ViaBackwards AND the ViaVersion it runs on.
   */
  @Column({ type: "varchar", length: 16, nullable: true })
  adapter: BedrockProtocolAdapter | null;

  /** `null` with an `adapter` only on a held candidate missing a verified build. */
  @Column({ name: "viaversion_artifact_id", type: "uuid", nullable: true })
  viaversionArtifactId: string | null;

  @Column({ name: "viabackwards_artifact_id", type: "uuid", nullable: true })
  viabackwardsArtifactId: string | null;

  @Column({ name: "geyser_java_version", type: "varchar", length: 32 })
  geyserJavaVersion: string;

  @Column({ name: "bedrock_versions", type: "jsonb" })
  bedrockVersions: string[];

  @Column({ name: "bedrock_protocol", type: "int" })
  bedrockProtocol: number;

  @Column({ name: "via_block_versions", type: "jsonb", nullable: true })
  viaBlockVersions: string[] | null;

  @Column({ name: "held_reason", type: "text", nullable: true })
  heldReason: string | null;

  @Column({ name: "promotion_rule", type: "varchar", length: 16, nullable: true })
  promotionRule: BedrockPromotionRule | null;

  @Column({ name: "promoted_at", type: "timestamptz", nullable: true })
  promotedAt: Date | null;

  @Column({ name: "blocked_reason", type: "text", nullable: true })
  blockedReason: string | null;

  @Column({ type: "boolean", default: false })
  pinned: boolean;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;
}
