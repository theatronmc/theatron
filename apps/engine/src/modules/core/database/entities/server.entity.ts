import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  type Relation,
} from "typeorm";
import type {
  Difficulty,
  EnrollmentFailureReason,
  ServerGameMode,
  ServerGameRules,
  ServerOperationalSettings,
  ServerRulesProjection,
  ContentCapabilityCatalog,
  NpcCapabilityCatalog,
} from "@apeyron-engineering/shared-types";
import { ServerType } from "engine/modules/core/database/enums/server-type.enum.ts";
import type { ServerTool } from "./server-tool.entity.ts";

/**
 * A Minecraft server belonging to a tenant. Content authoring lives in modules/authoring;
 * this row owns fleet/runtime identity only.
 *
 * `licenseKey` is the plugin's bearer credential — it is exchanged for a server JWT at
 * `api/mc/auth/register` (sprint 03), so it is unique ACROSS tenants and must never be
 * returned by a list endpoint. The reveal is its own authorized route.
 */
@Entity("servers")
@Index("IDX_servers_tenant", ["tenantId"])
@Index("IDX_servers_retained_created_at", ["createdAt"], {
  where: `"deleted_at" IS NULL`,
})
@Index("UQ_servers_license_key", ["licenseKey"], {
  unique: true,
  where: `"license_key" IS NOT NULL`,
})
@Index("UQ_servers_bedrock_relay_port", ["bedrockRelayPort"], {
  unique: true,
  where: `"bedrock_relay_port" IS NOT NULL AND "deleted_at" IS NULL`,
})
@Index("UQ_servers_tenant_creation_request", ["tenantId", "creationRequestId"], {
  unique: true,
  where: `"creation_request_id" IS NOT NULL`,
})
export class Server {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  /** Internal creation receipt survives soft deletion and is never part of fleet reads. */
  @Column({
    name: "creation_request_id",
    type: "uuid",
    nullable: true,
    select: false,
  })
  creationRequestId?: string | null;

  @Column({
    name: "creation_payload_hash",
    type: "varchar",
    length: 64,
    nullable: true,
    select: false,
  })
  creationPayloadHash?: string | null;

  @Column({ type: "varchar", length: 120 })
  name: string;

  /**
   * The Minecraft version, owned by the link handshake (ADR-0029): written from
   * `link.hello` on connect, never typed at creation. `null` until the server first links.
   *
   * `length: 32` — this now holds the plugin's REPORTED value (which was previously the
   * separate `reported_minecraft_version varchar(32)`); reported strings can carry snapshot
   * or brand suffixes longer than an authored `1.20.1`, so it inherits the wider bound.
   */
  @Column({
    name: "minecraft_version",
    type: "varchar",
    length: 32,
    nullable: true,
  })
  minecraftVersion?: string | null;

  /**
   * The operator's create-time version hint (ADR-0029 amendment, sprint 19). Chosen from the
   * plugin-release catalog's `release`-channel MC versions and written at creation. ORTHOGONAL
   * to `minecraft_version` above: that stays the handshake-owned REPORTED truth, this is only
   * the pre-link fallback. Resolution everywhere is `reported ?? declared` — the reported value
   * always wins once the plugin links, and this is never overwritten by the handshake.
   */
  @Column({
    name: "declared_minecraft_version",
    type: "varchar",
    length: 32,
    nullable: true,
  })
  declaredMinecraftVersion?: string | null;

  @Column({ type: "varchar", length: 16, default: ServerType.PRIVATE })
  type: ServerType;

  /**
   * Where this server's NPC brain lives. Carried over from the predecessor and written by
   * the admin UI; nothing reads it yet — the AI runtime is out of scope for the port
   * (ADR-0002).
   */
  @Column({
    name: "ai_engine_url",
    type: "varchar",
    length: 255,
    nullable: true,
  })
  aiEngineUrl?: string | null;

  @Column({ name: "license_key", type: "varchar", length: 128, nullable: true })
  licenseKey?: string | null;

  @Column({ type: "boolean", default: true })
  active: boolean;

  /**
   * Durable link presence, written by `modules/gateway` on connect and disconnect — NOT on
   * every heartbeat (see the migration for why that would be a write-amplification bug).
   *
   * `null` is meaningful: it means this server has NEVER linked, which is a different
   * state from "linked once and is currently offline". The install funnel is measured on
   * that distinction (ADR-0016), so do not collapse it into a boolean.
   */
  @Column({ name: "last_seen_at", type: "timestamptz", nullable: true })
  lastSeenAt?: Date | null;

  /** The first session ever (Sprint 203); stamped once, never moved. */
  @Column({ name: "first_linked_at", type: "timestamptz", nullable: true })
  firstLinkedAt?: Date | null;

  /** The last refused `/theatron link` attempt; cleared by a successful enrollment. */
  @Column({ name: "last_enrollment_failure", type: "varchar", length: 16, nullable: true })
  lastEnrollmentFailure?: EnrollmentFailureReason | null;

  @Column({ name: "last_enrollment_failure_at", type: "timestamptz", nullable: true })
  lastEnrollmentFailureAt?: Date | null;

  @Column({
    name: "plugin_version",
    type: "varchar",
    length: 64,
    nullable: true,
  })
  pluginVersion?: string | null;

  @Column({
    name: "plugin_target",
    type: "varchar",
    length: 96,
    nullable: true,
  })
  pluginTarget?: string | null;

  /** The extension runtime ABI the plugin reported at link. `null`: a plugin older than the field (ABI 6). */
  @Column({ name: "extension_runtime_abi", type: "integer", nullable: true })
  extensionRuntimeAbi?: number | null;

  @Column({ name: "server_brand", type: "varchar", length: 64, nullable: true })
  serverBrand?: string | null;

  /** Server-wide rules the operator saved (Instance config, sprint 12). `null` = never set. */
  @Column({ type: "varchar", length: 16, nullable: true })
  difficulty?: Difficulty | null;

  @Column({
    name: "default_game_mode",
    type: "varchar",
    length: 16,
    nullable: true,
  })
  defaultGameMode?: ServerGameMode | null;

  @Column({ name: "game_rules", type: "jsonb", nullable: true })
  gameRules?: ServerGameRules | null;

  @Column({ name: "operational_settings", type: "jsonb", nullable: true })
  operationalSettings?: ServerOperationalSettings | null;

  /**
   * Bedrock Support (ADR-0147 §1): off by default. It feeds the Server Module Plan only, never the
   * runtime snapshot, which stays portable and tenant-agnostic.
   */
  @Column({ name: "bedrock_support", type: "boolean", default: false })
  bedrockSupport: boolean;

  /**
   * The public UDP port the relay opens for this server's Bedrock players (ADR-0150 §10). Set on the
   * first Public Address token while Bedrock Support is on and kept for the server's life, so friends
   * save it once. Never returned by the server routes; the token carries it.
   */
  @Column({ name: "bedrock_relay_port", type: "integer", nullable: true, select: false })
  bedrockRelayPort?: number | null;

  /** Last capability/property catalog reported by this plugin runtime (ADR-0057). */
  @Column({ name: "content_capabilities", type: "jsonb", nullable: true })
  contentCapabilities?: ContentCapabilityCatalog | null;

  /** Last complete NPC capability/property catalog reported by the linked runtime (ADR-0058). */
  @Column({ name: "npc_capabilities", type: "jsonb", nullable: true })
  npcCapabilities?: NpcCapabilityCatalog | null;

  /** Snapshot of the projection at the last accepted publish; drives the saved-vs-published dot. */
  @Column({ name: "rules_published", type: "jsonb", nullable: true })
  rulesPublished?: ServerRulesProjection | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;

  /**
   * Soft-delete tombstone. Non-null means the server was removed from the fleet: TypeORM's
   * `@DeleteDateColumn` makes every read through the repository auto-exclude it, so the row
   * survives (children hidden under it) while disappearing from every listing. There is no
   * restore route yet — clearing this is a DB operation.
   */
  @DeleteDateColumn({ name: "deleted_at", type: "timestamptz", nullable: true })
  deletedAt?: Date | null;

  @OneToMany("ServerTool", (st: ServerTool) => st.server)
  tools: Relation<ServerTool>[];
}
