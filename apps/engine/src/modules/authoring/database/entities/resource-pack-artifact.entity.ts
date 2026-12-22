import { Column, CreateDateColumn, Entity, Index, OneToMany, PrimaryGeneratedColumn, type Relation } from "typeorm";
import type { ResourcePackExactTarget, ResourcePackNormalizedEntry } from "@apeyron-engineering/shared-types";
import type { ResourcePackBuild } from "./resource-pack-build.entity.ts";

@Entity("resource_pack_artifacts")
@Index("UQ_resource_pack_artifacts_target_sha256", ["exactTarget", "artifactSha256"], { unique: true })
export class ResourcePackArtifactEntity {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "exact_target", type: "varchar", length: 32 })
  exactTarget: ResourcePackExactTarget;

  @Column({ name: "artifact_sha256", type: "char", length: 64 })
  artifactSha256: string;

  @Column({ name: "minecraft_sha1", type: "char", length: 40 })
  minecraftSha1: string;

  @Column({ type: "uuid" })
  uuid: string;

  @Column({ name: "size_bytes", type: "bigint" })
  sizeBytes: string;

  @Column({ name: "pack_format", type: "int" })
  packFormat: number;

  @Column({ name: "protocol_min", type: "int" })
  protocolMin: number;

  @Column({ name: "protocol_max", type: "int" })
  protocolMax: number;

  @Column({ name: "object_key", type: "varchar", length: 512, unique: true })
  objectKey: string;

  @Column({ name: "public_url", type: "varchar", length: 2048 })
  publicUrl: string;

  @Column({ type: "jsonb", default: () => "'[]'::jsonb" })
  entries: ResourcePackNormalizedEntry[];

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @OneToMany("ResourcePackBuild", (build: ResourcePackBuild) => build.artifact)
  builds: Relation<ResourcePackBuild>[];
}
