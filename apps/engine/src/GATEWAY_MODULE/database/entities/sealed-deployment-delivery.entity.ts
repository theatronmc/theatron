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
import { Server } from "../../../CORE_MODULE/database/entities/server.entity.ts";
import { AcquiredDeployment } from "../../../AUTHORING_MODULE/database/entities/acquired-deployment.entity.ts";
import { DeploymentDelivery } from "../../../AUTHORING_MODULE/database/entities/deployment-delivery.entity.ts";
import { ServerInstallation } from "./server-installation.entity.ts";
import type { SealedDeploymentEnvelope } from "@apeyron-engineering/shared-types";

export const SEALED_DEPLOYMENT_DELIVERY_STATUS = {
  WAITING_FOR_INSTALLATION: "waiting_for_installation",
  PENDING_SEAL: "pending_seal",
  READY: "ready",
  DELIVERING: "delivering",
  STAGED: "staged",
  APPLIED: "applied",
  FAILED: "failed",
  SUPERSEDED: "superseded",
} as const;

export type SealedDeploymentDeliveryStatus =
  (typeof SEALED_DEPLOYMENT_DELIVERY_STATUS)[keyof typeof SEALED_DEPLOYMENT_DELIVERY_STATUS];

@Entity("sealed_deployment_deliveries")
@Index("IDX_sealed_deployment_deliveries_tenant", ["tenantId"])
@Index("IDX_sealed_deployment_deliveries_server", ["serverId"])
@Index("UQ_sealed_deployment_deliveries_delivery_installation", ["deploymentDeliveryId", "installationId"], {
  unique: true,
})
@Index("UQ_sealed_deployment_deliveries_delivery_waiting", ["deploymentDeliveryId"], {
  unique: true,
  where: `"installation_id" IS NULL`,
})
@Index("IDX_sealed_deployment_deliveries_installation", ["installationId"])
export class SealedDeploymentDelivery {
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

  @Column({ name: "deployment_delivery_id", type: "uuid" })
  deploymentDeliveryId: string;

  @ManyToOne(() => DeploymentDelivery, { onDelete: "CASCADE" })
  @JoinColumn({ name: "deployment_delivery_id", referencedColumnName: "id" })
  deploymentDelivery: Relation<DeploymentDelivery>;

  @Column({ name: "acquired_deployment_id", type: "uuid" })
  acquiredDeploymentId: string;

  @ManyToOne(() => AcquiredDeployment, { onDelete: "CASCADE" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "acquired_deployment_id", referencedColumnName: "id" },
  ])
  acquiredDeployment: Relation<AcquiredDeployment>;

  @Column({ name: "installation_id", type: "uuid", nullable: true })
  installationId: string | null;

  @ManyToOne(() => ServerInstallation, { nullable: true, onDelete: "RESTRICT" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "installation_id", referencedColumnName: "id" },
  ])
  installation?: Relation<ServerInstallation> | null;

  @Column({ name: "runtime_snapshot_content_hash", type: "char", length: 64 })
  runtimeSnapshotContentHash: string;

  @Column({ name: "seal_status", type: "varchar", length: 32 })
  sealStatus: SealedDeploymentDeliveryStatus;

  @Column({ name: "seal_error", type: "jsonb", nullable: true })
  sealError: Record<string, unknown> | null;

  @Column({ name: "sealed_envelope", type: "jsonb", nullable: true })
  sealedEnvelope: SealedDeploymentEnvelope | null;

  @Column({ name: "sealed_at", type: "timestamptz", nullable: true })
  sealedAt: Date | null;

  @CreateDateColumn({ name: "requested_at", type: "timestamptz" })
  requestedAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;
}
