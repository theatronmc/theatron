import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

@Entity("permission_bindings")
@Index("IDX_permission_bindings_tenant", ["tenantId"])
@Index("UQ_permission_bindings_provider", ["serverId", "subjectKind", "providerKey"], { unique: true })
@Index("UQ_permission_bindings_subject", ["serverId", "subjectKind", "subjectId"], { unique: true })
export class PermissionBinding {
  @PrimaryGeneratedColumn("uuid") id: string;
  @Column({ name: "tenant_id", type: "uuid" }) tenantId: string;
  @Column({ name: "server_id", type: "uuid" }) serverId: string;
  @Column({ name: "subject_kind", type: "varchar", length: 16 }) subjectKind: "role" | "track";
  @Column({ name: "subject_id", type: "varchar", length: 80 }) subjectId: string;
  @Column({ name: "provider_key", type: "varchar", length: 128 }) providerKey: string;
  @Column({ type: "varchar", length: 16, default: "observed" }) ownership: "observed" | "managed";
  @Column({ name: "expected_revision", type: "varchar", length: 128, nullable: true }) expectedRevision: string | null;
  @CreateDateColumn({ name: "created_at", type: "timestamptz" }) createdAt: Date;
  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" }) updatedAt: Date;
}
