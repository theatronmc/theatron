import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import type {
  BedrockPromotionRule,
  BedrockProtocolAdapter,
  BedrockProviderSetState,
} from "@apeyron-engineering/shared-types";

@Entity("bedrock_provider_sets")
@Index("UQ_bedrock_provider_sets_lane_seq", ["lane", "seq"], { unique: true })
export class BedrockProviderSet {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "varchar", length: 96 })
  lane: string;

  @Column({ type: "int" })
  seq: number;

  @Column({ type: "varchar", length: 16, default: "candidate" })
  state: BedrockProviderSetState;

  @Column({ name: "geyser_artifact_id", type: "uuid" })
  geyserArtifactId: string;

  @Column({ name: "floodgate_artifact_id", type: "uuid" })
  floodgateArtifactId: string;

  @Column({ type: "varchar", length: 16, nullable: true })
  adapter: BedrockProtocolAdapter | null;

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
