import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

@Entity("content_definitions")
@Index("IDX_content_definitions_tenant", ["tenantId"])
@Index("UQ_content_definitions_tenant_id_pair", ["tenantId", "id"], { unique: true })
export class ContentDefinition {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @Column({ name: "content_key", type: "varchar", length: 129 })
  key: string;

  @Column({ type: "varchar", length: 64 })
  kind: string;

  @Column({ name: "name", type: "varchar", length: 160 })
  label: string;

  @Column({ name: "schema_version", type: "int", default: 1 })
  schemaVersion: number;

  @Column({ type: "jsonb", default: () => "'{}'::jsonb" })
  body: Record<string, unknown>;

  @Column({ name: "authoring_metadata", type: "jsonb", default: () => "'{}'::jsonb" })
  authoringMetadata: Record<string, unknown>;

  @Column({ name: "lock_version", type: "int", default: 1 })
  lockVersion: number;

  @Column({ name: "archived_at", type: "timestamptz", nullable: true })
  archivedAt: Date | null;

  @Column({ name: "origin_product_version_id", type: "uuid", nullable: true })
  originProductVersionId: string | null;

  @Column({ name: "origin_source_ref", type: "varchar", length: 200, nullable: true })
  originSourceRef: string | null;

  @Column({ name: "platform_item_version_id", type: "uuid", nullable: true })
  platformItemVersionId: string | null;

  @Column({ name: "official_copy_lock", type: "varchar", length: 16, nullable: true })
  officialCopyLock: "locked" | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;
}
