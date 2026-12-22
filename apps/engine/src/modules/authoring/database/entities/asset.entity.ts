import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

@Entity("assets")
@Index("IDX_assets_tenant", ["tenantId"])
export class Asset {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @Column({ type: "char", length: 64 })
  hash: string;

  @Column({ type: "varchar", length: 255 })
  filename: string;

  @Column({ name: "content_type", type: "varchar", length: 120 })
  contentType: string;

  @Column({ name: "size_bytes", type: "bigint" })
  sizeBytes: string;

  @Column({ name: "storage_key", type: "varchar", length: 512 })
  storageKey: string;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;
}
