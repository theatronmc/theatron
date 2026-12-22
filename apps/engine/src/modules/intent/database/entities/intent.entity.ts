import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import type { StoryVariablesResetOutcome } from "@apeyron-engineering/shared-types";
import type { IntentType } from "engine/modules/intent/domain/intent.catalog.ts";

/**
 * The lifecycle of an intent (ADR-0011). It is terminal and explicit.
 *
 * A self-authorising human's row (ADR-0033) is born already approved and goes straight to
 * `dispatched`. A Server File Change (ADR-0130) is born `approved` by the approval decision and
 * then moves to `dispatched`. `proposed` is carried for B1's agent path, which pauses there
 * until a human approves.
 */
export type IntentStatus = "proposed" | "approved" | "dispatched" | "acked" | "failed" | "rejected";

/**
 * The outcome the plugin reported, snapshotted onto the row when it settles. `null` while the
 * intent is still in flight (or was `rejected` before dispatch). Never a state store — the
 * Minecraft server owns ban/mute STATE (ADR-0033); this is only the action's result.
 */
export interface IntentResult {
  ok: boolean;
  error?: string | null;
  /** A short provider-neutral code, or the structured Story State reset outcome (ADR-0132). */
  outcome?: string | StoryVariablesResetOutcome | null;
  from?: string | null;
  to?: string | null;
  /** Resulting file hash of an applied Server File Change (ADR-0130). */
  sha256?: string | null;
  /** Server File Backup the applied change kept (ADR-0130). */
  backupId?: string | null;
}

/**
 * One typed, audited control action (sprint 13, ADR-0011 / ADR-0033).
 *
 * ## Append-only on its decision, settle-once on its outcome
 *
 * The database trigger freezes the decision. It permits a single update to
 * status, result and settledAt, even when a writer bypasses the repository.
 *
 * ## `params` is a SNAPSHOT (ADR-0011)
 *
 * The params are captured jsonb, never a reference to live config — a later item rename must
 * not rewrite an audit row. This holds NO ban/mute state; that lives on the server.
 */
@Entity("intents")
@Index("IDX_intents_tenant", ["tenantId"])
@Index("IDX_intents_server_created", ["serverId", "createdAt"])
export class Intent {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  /** REQUIRED tenant scope — the isolation seam every scoped read filters on. Never null. */
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  /** The server the action targets. A foreign id never reaches here — resolved tenant-scoped. */
  @Column({ name: "server_id", type: "uuid" })
  serverId: string;

  /** The principal who acted. The "who kicked whom, when" the audit exists to answer. */
  @Column({ name: "actor_user_id", type: "uuid" })
  actorUserId: string;

  /** The catalog key. varchar-backed and extensible; the catalog validates the value. */
  @Column({ type: "varchar", length: 64 })
  type: IntentType;

  /** The in-game uuid of the player acted upon. A snapshot string, not a join. */
  @Column({ name: "target_uuid", type: "varchar", length: 64, nullable: true })
  targetUuid: string | null;

  /** The params SNAPSHOT captured at dispatch (ADR-0011). Frozen by the trigger. */
  @Column({ type: "jsonb", default: () => "'{}'::jsonb" })
  params: Record<string, unknown>;

  /** Where in the lifecycle this row is. Settled by the ack; frozen otherwise. */
  @Column({ type: "varchar", length: 16 })
  status: IntentStatus;

  /** The plugin's reported outcome, or `null` while in flight / rejected before dispatch. */
  @Column({ type: "jsonb", nullable: true })
  result?: IntentResult | null;

  /** DB-stamped decision time. Frozen by the trigger. */
  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  /** When the outcome landed, or `null` until it settles. An OUTCOME field — mutable once. */
  @Column({ name: "settled_at", type: "timestamptz", nullable: true })
  settledAt?: Date | null;
}
