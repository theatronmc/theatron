import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import type { StoryVariablesResetOutcome } from "@apeyron-engineering/shared-types";
import type { IntentType } from "engine/modules/intent/domain/intent.catalog.ts";

export type IntentStatus = "proposed" | "approved" | "dispatched" | "acked" | "failed" | "rejected";

export interface IntentResult {
  ok: boolean;
  error?: string | null;
  outcome?: string | StoryVariablesResetOutcome | null;
  from?: string | null;
  to?: string | null;
  sha256?: string | null;
  backupId?: string | null;
}

@Entity("intents")
@Index("IDX_intents_tenant", ["tenantId"])
@Index("IDX_intents_server_created", ["serverId", "createdAt"])
export class Intent {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @Column({ name: "server_id", type: "uuid" })
  serverId: string;

  @Column({ name: "actor_user_id", type: "uuid" })
  actorUserId: string;

  @Column({ type: "varchar", length: 64 })
  type: IntentType;

  @Column({ name: "target_uuid", type: "varchar", length: 64, nullable: true })
  targetUuid: string | null;

  @Column({ type: "jsonb", default: () => "'{}'::jsonb" })
  params: Record<string, unknown>;

  @Column({ type: "varchar", length: 16 })
  status: IntentStatus;

  @Column({ type: "jsonb", nullable: true })
  result?: IntentResult | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @Column({ name: "settled_at", type: "timestamptz", nullable: true })
  settledAt?: Date | null;
}
