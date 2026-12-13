import type { CapturedFlowBook, PublicationScope, PublicationState } from "@apeyron-engineering/shared-types";
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  type Relation,
} from "typeorm";
import { Server } from "../../../CORE_MODULE/database/entities/server.entity.ts";
import { RuntimeSnapshot } from "./runtime-snapshot.entity.ts";
import { DeploymentDelivery } from "./deployment-delivery.entity.ts";
import { ResourcePackBuild } from "./resource-pack-build.entity.ts";
import { ResourcePackArtifactEntity } from "./resource-pack-artifact.entity.ts";
import type { ResourcePackExactTarget } from "@apeyron-engineering/shared-types";

export type PublicationActorKind = "human" | "system" | "legacy";

@Entity("acquired_deployments")
@Index("IDX_acquired_deployments_tenant", ["tenantId"])
@Index("IDX_acquired_deployments_server", ["serverId"])
@Index("IDX_acquired_deployments_snapshot", ["runtimeSnapshotId"])
@Index("UQ_acquired_deployments_tenant_id_pair", ["tenantId", "id"], {
  unique: true,
})
@Index(
  "UQ_acquired_deployments_server_idempotency",
  ["tenantId", "serverId", "idempotencyKey"],
  {
    unique: true,
  },
)
export class AcquiredDeployment {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @Column({ name: "server_id", type: "uuid" })
  serverId: string;

  @Column({ name: "runtime_snapshot_id", type: "uuid" })
  runtimeSnapshotId: string;

  @Column({ name: "idempotency_key", type: "varchar", length: 128 })
  idempotencyKey: string;

  @Column({ name: "source_hash", type: "char", length: 64 })
  sourceHash: string;

  @Column({ name: "publication_scope", type: "varchar", length: 64, default: "all" })
  publicationScope: PublicationScope;

  @Column({ name: "publication_state", type: "jsonb", default: () => `'{"version":1,"slices":{}}'::jsonb` })
  publicationState: PublicationState;

  /** Human-readable publication evidence remains in the tenant's cloud ledger, never in Paper payloads. */
  @Column({ name: "flow_book_review", type: "jsonb", nullable: true })
  flowBookReview: CapturedFlowBook | null;

  @Column({ name: "compiler_version", type: "varchar", length: 64 })
  compilerVersion: string;

  @Column({
    name: "actor_kind",
    type: "varchar",
    length: 16,
    default: "legacy",
  })
  actorKind: PublicationActorKind;

  @Column({ name: "actor_user_id", type: "uuid", nullable: true })
  actorUserId: string | null;

  @Column({
    name: "actor_display_name",
    type: "varchar",
    length: 160,
    default: "Sistema",
  })
  actorDisplayName: string;

  @Column({
    name: "publication_message",
    type: "varchar",
    length: 500,
    nullable: true,
  })
  publicationMessage: string | null;

  @Column({
    name: "review_counts",
    type: "jsonb",
    default: () => `'{"added":0,"modified":0,"removed":0}'::jsonb`,
  })
  reviewCounts: { added: number; modified: number; removed: number };

  @Column({
    name: "active_baseline_content_hash",
    type: "char",
    length: 64,
    nullable: true,
  })
  activeBaselineContentHash: string | null;

  @Column({
    name: "active_baseline_deployment_id",
    type: "uuid",
    nullable: true,
  })
  activeBaselineDeploymentId: string | null;

  @Column({ name: "resource_pack_build_id", type: "uuid", nullable: true })
  resourcePackBuildId: string | null;

  @Column({ name: "resource_pack_artifact_id", type: "uuid", nullable: true })
  resourcePackArtifactId: string | null;

  @Column({ name: "exact_target", type: "varchar", length: 32 })
  exactTarget: ResourcePackExactTarget;

  @Column({ name: "presentation_input_hash", type: "char", length: 64 })
  presentationInputHash: string;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @ManyToOne(() => Server, { onDelete: "CASCADE" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "server_id", referencedColumnName: "id" },
  ])
  server: Relation<Server>;

  @ManyToOne(
    () => RuntimeSnapshot,
    (snapshot) => snapshot.acquiredDeployments,
    { onDelete: "RESTRICT" },
  )
  @JoinColumn({ name: "runtime_snapshot_id", referencedColumnName: "id" })
  runtimeSnapshot: Relation<RuntimeSnapshot>;

  @OneToMany(
    () => DeploymentDelivery,
    (delivery) => delivery.acquiredDeployment,
  )
  deliveries: Relation<DeploymentDelivery>[];

  @ManyToOne(() => ResourcePackBuild, { nullable: true, onDelete: "RESTRICT" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "resource_pack_build_id", referencedColumnName: "id" },
  ])
  resourcePackBuild: Relation<ResourcePackBuild> | null;

  @ManyToOne(() => ResourcePackArtifactEntity, { nullable: true, onDelete: "RESTRICT" })
  @JoinColumn({ name: "resource_pack_artifact_id" })
  resourcePackArtifact: Relation<ResourcePackArtifactEntity> | null;
}
