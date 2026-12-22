import { Column, CreateDateColumn, Entity, Index, OneToMany, PrimaryGeneratedColumn, type Relation } from "typeorm";
import type { RuntimeSnapshotManifest } from "@apeyron-engineering/shared-types";
import type { AcquiredDeployment } from "./acquired-deployment.entity.ts";

@Entity("runtime_snapshots")
@Index("UQ_runtime_snapshots_content_hash", ["contentHash"], { unique: true })
export class RuntimeSnapshot {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "content_hash", type: "char", length: 64 })
  contentHash: string;

  @Column({ name: "format_version", type: "integer" })
  formatVersion: number;

  @Column({ name: "canonical_json", type: "text" })
  canonicalJson: string;

  @Column({ type: "jsonb" })
  manifest: RuntimeSnapshotManifest;

  @Column({ name: "size_bytes", type: "bigint" })
  sizeBytes: string;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @OneToMany("AcquiredDeployment", (deployment: AcquiredDeployment) => deployment.runtimeSnapshot)
  acquiredDeployments: Relation<AcquiredDeployment>[];
}
