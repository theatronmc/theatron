import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
} from "typeorm";
import type { SealedDeploymentEnvelope } from "@apeyron-engineering/shared-types";
import { AcquiredDeployment } from "../../../AUTHORING_MODULE/database/entities/acquired-deployment.entity.ts";
import { Server } from "../../../CORE_MODULE/database/entities/server.entity.ts";
import { ServerInstallation } from "./server-installation.entity.ts";

@Entity("sealed_deployment_assets")
@Index("IDX_sealed_deployment_assets_tenant", ["tenantId"])
@Index("IDX_sealed_deployment_assets_server", ["serverId"])
@Index("IDX_sealed_deployment_assets_installation", ["installationId"])
@Index("UQ_sealed_deployment_assets_context_hash", [
  "tenantId",
  "serverId",
  "installationId",
  "acquiredDeploymentId",
  "assetHash",
], { unique: true })
export class SealedDeploymentAsset {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @Column({ name: "server_id", type: "uuid" })
  serverId: string;

  @ManyToOne(() => Server, { onDelete: "CASCADE" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "server_id", referencedColumnName: "id" },
  ])
  server: Relation<Server>;

  @Column({ name: "installation_id", type: "uuid" })
  installationId: string;

  @ManyToOne(() => ServerInstallation, { onDelete: "RESTRICT" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "installation_id", referencedColumnName: "id" },
  ])
  installation: Relation<ServerInstallation>;

  @Column({ name: "acquired_deployment_id", type: "uuid" })
  acquiredDeploymentId: string;

  @ManyToOne(() => AcquiredDeployment, { onDelete: "CASCADE" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "acquired_deployment_id", referencedColumnName: "id" },
  ])
  acquiredDeployment: Relation<AcquiredDeployment>;

  @Column({ name: "runtime_snapshot_content_hash", type: "char", length: 64 })
  runtimeSnapshotContentHash: string;

  @Column({ name: "asset_hash", type: "char", length: 64 })
  assetHash: string;

  @Column({ name: "media_type", type: "varchar", length: 120 })
  mediaType: string;

  @Column({ name: "logical_path", type: "varchar", length: 512, nullable: true })
  logicalPath: string | null;

  @Column({ name: "asset_size_bytes", type: "bigint" })
  assetSizeBytes: string;

  @Column({ name: "sealed_envelope", type: "jsonb" })
  sealedEnvelope: SealedDeploymentEnvelope;

  @CreateDateColumn({ name: "sealed_at", type: "timestamptz" })
  sealedAt: Date;
}
