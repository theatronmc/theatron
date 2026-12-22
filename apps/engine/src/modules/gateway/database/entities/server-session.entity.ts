import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from "typeorm";
import { Server } from "engine/modules/core";
import { ServerInstallation } from "./server-installation.entity.ts";

@Entity("server_sessions")
@Index("UQ_server_sessions_current", ["serverId"], { unique: true, where: "disconnected_at IS NULL" })
@Index("UQ_server_sessions_tenant_identity", ["tenantId", "id"], { unique: true })
@Index("IDX_server_sessions_tenant", ["tenantId"])
@Index("IDX_server_sessions_server_connected", ["serverId", "connectedAt"])
export class ServerSession {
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

  @Column({ name: "installation_id", type: "uuid", nullable: true })
  installationId?: string | null;

  @ManyToOne(() => ServerInstallation, { nullable: true, onDelete: "RESTRICT" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "installation_id", referencedColumnName: "id" },
  ])
  installation?: Relation<ServerInstallation> | null;

  @Column({ name: "connected_at", type: "timestamptz" })
  connectedAt: Date;

  @Column({ name: "disconnected_at", type: "timestamptz", nullable: true })
  disconnectedAt?: Date | null;

  @Column({ name: "last_heartbeat_at", type: "timestamptz", nullable: true })
  lastHeartbeatAt?: Date | null;

  @Column({ name: "plugin_version", type: "varchar", length: 64, nullable: true })
  pluginVersion?: string | null;

  @Column({ name: "plugin_target", type: "varchar", length: 96, nullable: true })
  pluginTarget?: string | null;

  @Column({ name: "runtime_capabilities", type: "jsonb", default: () => "'[]'::jsonb" })
  runtimeCapabilities: string[];

  @Column({ name: "minecraft_version", type: "varchar", length: 32, nullable: true })
  minecraftVersion?: string | null;

  @Column({ name: "server_brand", type: "varchar", length: 64, nullable: true })
  serverBrand?: string | null;

  @Column({ name: "remote_ip", type: "varchar", length: 64, nullable: true })
  remoteIp?: string | null;

  @Column({ name: "node_id", type: "varchar", length: 64 })
  nodeId: string;

  @Column({ name: "close_code", type: "integer", nullable: true })
  closeCode?: number | null;

  @Column({ name: "close_reason", type: "varchar", length: 160, nullable: true })
  closeReason?: string | null;
}
