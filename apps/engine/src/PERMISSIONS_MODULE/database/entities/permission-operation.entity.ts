import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

export type PermissionOperationKind = "import" | "refresh" | "repair";
export type PermissionOperationStatus = "waiting" | "players" | "completed" | "failed";

@Entity("permission_operations")
@Index("IDX_permission_operations_tenant", ["tenantId"])
@Index("IDX_permission_operations_server", ["serverId"])
export class PermissionOperation {
  @PrimaryGeneratedColumn("uuid") id: string;
  @Column({ name: "tenant_id", type: "uuid" }) tenantId: string;
  @Column({ name: "server_id", type: "uuid" }) serverId: string;
  @Column({ type: "varchar", length: 16 }) kind: PermissionOperationKind;
  @Column({ type: "varchar", length: 16, default: "waiting" }) status: PermissionOperationStatus;
  @Column({ name: "actor_user_id", type: "uuid", nullable: true }) actorUserId: string | null;
  @Column({ type: "varchar", length: 128, nullable: true }) cursor: string | null;
  @Column({ type: "integer", default: 0 }) processed: number;
  @Column({ type: "integer", nullable: true }) total: number | null;
  @Column({ type: "varchar", length: 64, nullable: true }) fingerprint: string | null;
  @Column({ type: "varchar", length: 500, nullable: true }) error: string | null;
  @CreateDateColumn({ name: "created_at", type: "timestamptz" }) createdAt: Date;
  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" }) updatedAt: Date;
}
