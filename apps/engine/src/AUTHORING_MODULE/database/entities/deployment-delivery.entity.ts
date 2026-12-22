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
import { AcquiredDeployment } from "./acquired-deployment.entity.ts";

export const DEPLOYMENT_DELIVERY_STATUS = {
  PENDING: "pending",
  SUPERSEDED: "superseded",
  DELIVERING: "delivering",
  STAGED: "staged",
  DELIVERED: "delivered",
  APPLIED: "applied",
  FAILED: "failed",
} as const;

export type DeploymentDeliveryStatus = (typeof DEPLOYMENT_DELIVERY_STATUS)[keyof typeof DEPLOYMENT_DELIVERY_STATUS];

@Entity("deployment_deliveries")
@Index("IDX_deployment_deliveries_tenant", ["tenantId"])
@Index("IDX_deployment_deliveries_server", ["serverId"])
@Index("IDX_deployment_deliveries_acquisition", ["acquiredDeploymentId"])
export class DeploymentDelivery {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @Column({ name: "server_id", type: "uuid" })
  serverId: string;

  @Column({ name: "acquired_deployment_id", type: "uuid" })
  acquiredDeploymentId: string;

  @Column({ type: "varchar", length: 24, default: DEPLOYMENT_DELIVERY_STATUS.PENDING })
  status: DeploymentDeliveryStatus;

  @Column({ name: "attempt_count", type: "integer", default: 0 })
  attemptCount: number;

  @Column({ name: "last_error", type: "jsonb", nullable: true })
  lastError: Record<string, unknown> | null;

  @CreateDateColumn({ name: "requested_at", type: "timestamptz" })
  requestedAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;

  @ManyToOne(() => Server, { onDelete: "CASCADE" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "server_id", referencedColumnName: "id" },
  ])
  server: Relation<Server>;

  @ManyToOne(() => AcquiredDeployment, (deployment) => deployment.deliveries, { onDelete: "CASCADE" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "acquired_deployment_id", referencedColumnName: "id" },
  ])
  acquiredDeployment: Relation<AcquiredDeployment>;
}
