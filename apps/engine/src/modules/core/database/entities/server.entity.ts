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

  @Column({
    name: "minecraft_version",
    type: "varchar",
    length: 32,
    nullable: true,
  })
  minecraftVersion?: string | null;

  @Column({
    name: "declared_minecraft_version",
    type: "varchar",
    length: 32,
    nullable: true,
  })
  declaredMinecraftVersion?: string | null;

  @Column({ type: "varchar", length: 16, default: ServerType.PRIVATE })
  type: ServerType;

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

  @Column({ name: "last_seen_at", type: "timestamptz", nullable: true })
  lastSeenAt?: Date | null;

  @Column({ name: "first_linked_at", type: "timestamptz", nullable: true })
  firstLinkedAt?: Date | null;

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

  @Column({ name: "extension_runtime_abi", type: "integer", nullable: true })
  extensionRuntimeAbi?: number | null;

  @Column({ name: "server_brand", type: "varchar", length: 64, nullable: true })
  serverBrand?: string | null;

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

  @Column({ name: "bedrock_support", type: "boolean", default: false })
  bedrockSupport: boolean;

  @Column({ name: "bedrock_relay_port", type: "integer", nullable: true, select: false })
  bedrockRelayPort?: number | null;

  @Column({ name: "content_capabilities", type: "jsonb", nullable: true })
  contentCapabilities?: ContentCapabilityCatalog | null;

  @Column({ name: "npc_capabilities", type: "jsonb", nullable: true })
  npcCapabilities?: NpcCapabilityCatalog | null;

  @Column({ name: "rules_published", type: "jsonb", nullable: true })
  rulesPublished?: ServerRulesProjection | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;

  @DeleteDateColumn({ name: "deleted_at", type: "timestamptz", nullable: true })
  deletedAt?: Date | null;

  @OneToMany("ServerTool", (st: ServerTool) => st.server)
  tools: Relation<ServerTool>[];
}
