import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import type { PermissionDraft, PermissionProviderState } from "@apeyron-engineering/shared-types";

/** Server-scoped management switch and last authenticated provider observation. */
@Entity("server_permission_states")
@Index("UQ_server_permission_states_server", ["serverId"], { unique: true })
@Index("IDX_server_permission_states_tenant", ["tenantId"])
export class ServerPermissionState {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @Column({ name: "server_id", type: "uuid" })
  serverId: string;

  @Column({ type: "boolean", default: false })
  enabled: boolean;

  @Column({ name: "provider_state", type: "varchar", length: 32, default: "absent" })
  providerState: PermissionProviderState;

  @Column({ name: "provider_version", type: "varchar", length: 64, nullable: true })
  providerVersion: string | null;

  @Column({ name: "api_version", type: "varchar", length: 32, nullable: true })
  apiVersion: string | null;

  @Column({ name: "required_api_version", type: "varchar", length: 32, default: "5.5" })
  requiredApiVersion: string;

  @Column({ type: "varchar", length: 500, nullable: true })
  reason: string | null;

  @Column({ type: "jsonb", default: () => '\'{"roles":[],"tracks":[],"defaultRoleId":null}\'::jsonb' })
  draft: PermissionDraft;

  @Column({ name: "lock_version", type: "integer", default: 0 })
  lockVersion: number;

  @Column({ name: "source_hash", type: "varchar", length: 64, nullable: true })
  sourceHash: string | null;

  @Column({ name: "provider_fingerprint", type: "varchar", length: 128, nullable: true })
  providerFingerprint: string | null;

  @Column({ name: "observed_provider_fingerprint", type: "varchar", length: 128, nullable: true })
  observedProviderFingerprint: string | null;

  @Column({ name: "observed_provider_deployment_id", type: "varchar", length: 128, nullable: true })
  observedProviderDeploymentId: string | null;

  @Column({ name: "baseline", type: "jsonb", nullable: true })
  baseline: PermissionDraft | null;

  @Column({ name: "active_deployment_id", type: "uuid", nullable: true })
  activeDeploymentId: string | null;

  @Column({ name: "repair_required", type: "boolean", default: false })
  repairRequired: boolean;

  @Column({ name: "import_decision", type: "varchar", length: 16, default: "unanswered" })
  importDecision: "unanswered" | "accepted" | "declined";

  @Column({ type: "jsonb", default: () => "'[]'::jsonb" })
  conflicts: Array<Record<string, unknown>>;

  @Column({ type: "jsonb", default: () => "'[]'::jsonb" })
  catalog: Array<Record<string, unknown>>;

  @Column({ name: "catalog_revision", type: "varchar", length: 64, nullable: true })
  catalogRevision: string | null;

  @Column({ type: "jsonb", default: () => "'[]'::jsonb" })
  retirements: Array<{
    roleId: string;
    providerKey: string;
    replacementRoleId: string | null;
    replacementProviderKey: string | null;
    remove: boolean;
  }>;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;
}
