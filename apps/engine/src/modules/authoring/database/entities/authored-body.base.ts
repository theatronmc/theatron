import { Column, CreateDateColumn, DeleteDateColumn, UpdateDateColumn } from "typeorm";

export abstract class AuthoredBody {
  @Column({ name: "schema_version", type: "int", default: 1 })
  schemaVersion: number;

  @Column({ type: "jsonb", default: () => "'{}'::jsonb" })
  body: Record<string, unknown>;

  @Column({ name: "authoring_metadata", type: "jsonb", default: () => "'{}'::jsonb" })
  authoringMetadata: Record<string, unknown>;

  @Column({ name: "lock_version", type: "int", default: 1 })
  lockVersion: number;
}

export abstract class AuthoredRecord extends AuthoredBody {
  @Column({ type: "varchar", length: 64 })
  kind: string;

  @Column({ type: "varchar", length: 129 })
  key: string;

  @Column({ type: "varchar", length: 160 })
  label: string;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;

  @DeleteDateColumn({ name: "deleted_at", type: "timestamptz", nullable: true })
  deletedAt: Date | null;
}
