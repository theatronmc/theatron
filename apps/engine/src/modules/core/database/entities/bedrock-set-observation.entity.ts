import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/**
 * The last Bedrock outcome one server reported on one Set (ADR-0147 §5), upserted from the
 * heartbeat in Sprint 194.5 and counted by automatic rollback. Platform-owned and keyed by server
 * id: it carries no tenant and is never exposed on a tenant route.
 */
@Entity("bedrock_set_observations")
@Index("UQ_bedrock_set_observations_server_set", ["serverId", "setId"], { unique: true })
export class BedrockSetObservation {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "server_id", type: "uuid" })
  serverId: string;

  @Column({ name: "set_id", type: "uuid" })
  setId: string;

  @Column({ type: "varchar", length: 16 })
  outcome: "healthy" | "failed";

  /** Whether the server was healthy on the Set it moved from: only those failures are evidence. */
  @Column({ name: "healthy_on_previous", type: "boolean" })
  healthyOnPrevious: boolean;

  @Column({ name: "reported_at", type: "timestamptz" })
  reportedAt: Date;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;
}
