import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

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

  @Column({ name: "healthy_on_previous", type: "boolean" })
  healthyOnPrevious: boolean;

  @Column({ name: "reported_at", type: "timestamptz" })
  reportedAt: Date;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;
}
