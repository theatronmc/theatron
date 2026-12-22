import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import type { ExtensionDependencyLock } from "@apeyron-engineering/shared-types/extensions";

@Entity("server_extension_desired")
@Index("UQ_server_extension_desired", ["tenantId", "serverId"], { unique: true })
export class ServerExtensionDesired {
  @PrimaryGeneratedColumn("uuid") id: string;
  @Column({ type: "uuid", name: "tenant_id" }) tenantId: string;
  @Column({ type: "uuid", name: "server_id" }) serverId: string;
  @Column({ type: "integer" }) generation: number;
  @Column({ type: "varchar", length: 64, name: "lock_digest" }) lockDigest: string;
  @Column({ type: "jsonb", name: "dependency_lock" }) dependencyLock: ExtensionDependencyLock;
  @Column({ type: "uuid", name: "requested_by", select: false }) requestedBy: string;
  @Column({ type: "timestamptz", name: "requested_at" }) requestedAt: Date;
}
