import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import type { ExtensionRuntimeObservation } from "@apeyron-engineering/shared-types/extensions";

@Entity("server_extension_observed")
@Index("UQ_server_extension_observed", ["tenantId", "serverId"], { unique: true })
export class ServerExtensionObserved {
  @PrimaryGeneratedColumn("uuid") id: string;
  @Column({ type: "uuid", name: "tenant_id" }) tenantId: string;
  @Column({ type: "uuid", name: "server_id" }) serverId: string;
  @Column({ type: "uuid", name: "installation_id" }) installationId: string;
  @Column({ type: "uuid", name: "session_id" }) sessionId: string;
  @Column({ type: "integer" }) sequence: number;
  @Column({ type: "varchar", length: 64, name: "report_digest" }) reportDigest: string;
  @Column({ type: "jsonb" }) report: ExtensionRuntimeObservation;
  @Column({ type: "timestamptz", name: "observed_at" }) observedAt: Date;
}
