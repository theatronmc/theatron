import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  type Relation,
} from "typeorm";
import type {
  ResourcePackBedrockOutcome,
  ResourcePackBuildInput,
  ResourcePackBuildStatus,
  ResourcePackDiagnostic,
  ResourcePackExactTarget,
} from "@apeyron-engineering/shared-types";
import { Server } from "../../../CORE_MODULE/database/entities/server.entity.ts";
import { ResourcePackArtifactEntity } from "./resource-pack-artifact.entity.ts";
import { BedrockPackArtifactEntity } from "./bedrock-pack-artifact.entity.ts";

@Entity("resource_pack_builds")
@Index("IDX_resource_pack_builds_tenant", ["tenantId"])
@Index("IDX_resource_pack_builds_server", ["serverId"])
@Index("UQ_resource_pack_builds_tenant_server_identity", ["tenantId", "serverId", "buildIdentity"], { unique: true })
@Index("UQ_resource_pack_builds_tenant_id_pair", ["tenantId", "id"], { unique: true })
export class ResourcePackBuild {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @Column({ name: "server_id", type: "uuid" })
  serverId: string;

  @Column({ name: "build_identity", type: "char", length: 64 })
  buildIdentity: string;

  @Column({ name: "presentation_input_hash", type: "char", length: 64 })
  presentationInputHash: string;

  @Column({ name: "exact_target", type: "varchar", length: 32 })
  exactTarget: ResourcePackExactTarget;

  @Column({ name: "compiler_version", type: "varchar", length: 64 })
  compilerVersion: string;

  @Column({ type: "varchar", length: 16, default: "pending" })
  status: ResourcePackBuildStatus;

  @Column({ name: "attempt_count", type: "int", default: 0 })
  attemptCount: number;

  @Column({ name: "max_attempts", type: "int", default: 3 })
  maxAttempts: number;

  @Column({ name: "failure_code", type: "varchar", length: 96, nullable: true })
  failureCode: string | null;

  @Column({ type: "jsonb", default: () => "'[]'::jsonb" })
  diagnostics: ResourcePackDiagnostic[];

  @Column({ name: "build_input", type: "jsonb" })
  buildInput: ResourcePackBuildInput;

  /**
   * The plan's `resource-pack.max-bytes` when the build was requested (Sprint 148): the worker
   * refuses a built pack above it. Part of the build identity. Null only for older builds.
   */
  @Column({ name: "max_artifact_bytes", type: "bigint", nullable: true })
  maxArtifactBytes: string | null;

  @Column({ name: "artifact_id", type: "uuid", nullable: true })
  artifactId: string | null;

  /** Only on a succeeded Bedrock build whose Bedrock Pack was built and published (ADR-0152). */
  @Column({ name: "bedrock_artifact_id", type: "uuid", nullable: true })
  bedrockArtifactId: string | null;

  /** What the Bedrock half did per Item and why it failed, on a succeeded Bedrock build. */
  @Column({ name: "bedrock_outcome", type: "jsonb", nullable: true })
  bedrockOutcome: ResourcePackBedrockOutcome | null;

  @Column({ name: "started_at", type: "timestamptz", nullable: true })
  startedAt: Date | null;

  @Column({ name: "completed_at", type: "timestamptz", nullable: true })
  completedAt: Date | null;

  @Column({ name: "requested_at", type: "timestamptz", default: () => "now()" })
  requestedAt: Date;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;

  @ManyToOne(() => Server, { onDelete: "CASCADE" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "server_id", referencedColumnName: "id" },
  ])
  server: Relation<Server>;

  @ManyToOne(() => ResourcePackArtifactEntity, (artifact) => artifact.builds, {
    nullable: true,
    onDelete: "RESTRICT",
  })
  @JoinColumn({ name: "artifact_id" })
  artifact: Relation<ResourcePackArtifactEntity> | null;

  @ManyToOne(() => BedrockPackArtifactEntity, { nullable: true, onDelete: "RESTRICT" })
  @JoinColumn({ name: "bedrock_artifact_id" })
  bedrockArtifact: Relation<BedrockPackArtifactEntity> | null;
}
