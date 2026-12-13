import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import type { BedrockPackVersion, ResourcePackExactTarget } from "@apeyron-engineering/shared-types";

/** The Bedrock Pack and its mappings (ADR-0152 §1), content-addressed and shared across builds. */
@Entity("bedrock_pack_artifacts")
@Index("UQ_bedrock_pack_artifacts_content", ["exactTarget", "packSha256", "mappingsSha256"], { unique: true })
export class BedrockPackArtifactEntity {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "exact_target", type: "varchar", length: 32 })
  exactTarget: ResourcePackExactTarget;

  @Column({ name: "pack_sha256", type: "char", length: 64 })
  packSha256: string;

  @Column({ type: "uuid" })
  uuid: string;

  @Column({ type: "jsonb" })
  version: BedrockPackVersion;

  @Column({ name: "size_bytes", type: "bigint" })
  sizeBytes: string;

  @Column({ name: "pack_object_key", type: "varchar", length: 512 })
  packObjectKey: string;

  @Column({ name: "pack_public_url", type: "varchar", length: 2048 })
  packPublicUrl: string;

  @Column({ name: "mappings_sha256", type: "char", length: 64 })
  mappingsSha256: string;

  @Column({ name: "mappings_size_bytes", type: "bigint" })
  mappingsSizeBytes: string;

  @Column({ name: "mappings_object_key", type: "varchar", length: 512 })
  mappingsObjectKey: string;

  @Column({ name: "mappings_public_url", type: "varchar", length: 2048 })
  mappingsPublicUrl: string;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;
}
