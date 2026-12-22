import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

@Entity("server_permission_players")
@Index("IDX_server_permission_players_tenant", ["tenantId"])
@Index("UQ_server_permission_players_identity", ["serverId", "minecraftUuid"], { unique: true })
export class ServerPermissionPlayer {
  @PrimaryGeneratedColumn("uuid") id: string;
  @Column({ name: "tenant_id", type: "uuid" }) tenantId: string;
  @Column({ name: "server_id", type: "uuid" }) serverId: string;
  @Column({ name: "minecraft_uuid", type: "uuid" }) minecraftUuid: string;
  @Column({ name: "last_known_username", type: "varchar", length: 32, nullable: true }) lastKnownUsername:
    string | null;
  @Column({ type: "jsonb" }) snapshot: Record<string, unknown>;
  @CreateDateColumn({ name: "created_at", type: "timestamptz" }) createdAt: Date;
  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" }) updatedAt: Date;
}
