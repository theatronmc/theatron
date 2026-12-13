import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from "typeorm";

/**
 * An uploaded binary — a schematic today — addressed by the SHA-256 of its bytes.
 *
 * Content addressing is not an optimisation. It is what lets a package name its assets in a
 * way that survives export: the manifest refers to a schematic by its hash, and two tenants
 * who upload the same bytes get the same hash, so a package imported elsewhere can discover
 * that the bytes it needs are already present rather than re-uploading them.
 *
 * The row is metadata; the bytes live in S3 under `storage_key`. `hash` is the identity —
 * the UUID primary key exists only because the rest of the schema keys on UUIDs, and nothing
 * should ever reference an asset by it.
 *
 * Deduped PER TENANT (see the migration): a global dedup would turn "upload succeeded, we
 * already had it" into a cross-tenant existence oracle.
 */
@Entity("assets")
@Index("IDX_assets_tenant", ["tenantId"])
export class Asset {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  /** Lowercase hex SHA-256 of the bytes. The real identity of the asset. */
  @Column({ type: "char", length: 64 })
  hash: string;

  @Column({ type: "varchar", length: 255 })
  filename: string;

  @Column({ name: "content_type", type: "varchar", length: 120 })
  contentType: string;

  @Column({ name: "size_bytes", type: "bigint" })
  sizeBytes: string;

  /** The S3 object key. Tenant-prefixed, so an upload cannot write into another's namespace. */
  @Column({ name: "storage_key", type: "varchar", length: 512 })
  storageKey: string;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;
}
