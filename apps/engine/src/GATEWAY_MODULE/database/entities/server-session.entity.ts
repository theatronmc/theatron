import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
} from "typeorm";
import { Server } from "../../../CORE_MODULE/database/entities/server.entity.ts";
import { ServerInstallation } from "./server-installation.entity.ts";

/**
 * One row per link session: the plugin connected at T, was last heard from at T', and
 * disconnected at T'' for this reason.
 *
 * This row owns durable current-session authorization across engine replicas as well as
 * connection history. Every accepted heartbeat updates its database-clock timestamp; a
 * process-local registry cannot authorize runtime requests received by another replica.
 *
 * Relations are declared for TypeORM metadata and schema clarity, but gateway writes pass
 * scalar ids only from socket lifecycle callbacks.
 */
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

  /** `null` while the session is open. The partial index is over exactly this predicate. */
  @Column({ name: "disconnected_at", type: "timestamptz", nullable: true })
  disconnectedAt?: Date | null;

  /**
   * The fine-grained liveness signal, kept here rather than on `servers` so a heartbeat
   * never contends with the aggregate root every other table joins to.
   */
  @Column({ name: "last_heartbeat_at", type: "timestamptz", nullable: true })
  lastHeartbeatAt?: Date | null;

  @Column({ name: "plugin_version", type: "varchar", length: 64, nullable: true })
  pluginVersion?: string | null;

  @Column({ name: "plugin_target", type: "varchar", length: 96, nullable: true })
  pluginTarget?: string | null;

  /** Authenticated hello evidence, readable across replicas only while this session is current. */
  @Column({ name: "runtime_capabilities", type: "jsonb", default: () => "'[]'::jsonb" })
  runtimeCapabilities: string[];

  @Column({ name: "minecraft_version", type: "varchar", length: 32, nullable: true })
  minecraftVersion?: string | null;

  @Column({ name: "server_brand", type: "varchar", length: 64, nullable: true })
  serverBrand?: string | null;

  /**
   * The address the socket came from, for support and abuse triage. Behind a proxy this
   * is only as trustworthy as `trust proxy` makes it — it is a diagnostic, never an
   * authorization input.
   */
  @Column({ name: "remote_ip", type: "varchar", length: 64, nullable: true })
  remoteIp?: string | null;

  /** Which engine replica held the socket. Meaningless at one replica, essential at two. */
  @Column({ name: "node_id", type: "varchar", length: 64 })
  nodeId: string;

  /** The WebSocket close code, so "why did it drop" survives the process that saw it. */
  @Column({ name: "close_code", type: "integer", nullable: true })
  closeCode?: number | null;

  @Column({ name: "close_reason", type: "varchar", length: 160, nullable: true })
  closeReason?: string | null;
}
