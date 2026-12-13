import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  type Relation,
} from "typeorm";
import type {
  PluginReleaseArtifact,
  PluginReleaseCertificationGates,
  PluginReleaseCertificationKind,
  PluginModulePackContribution,
} from "@apeyron-engineering/shared-types";
import { PluginRelease } from "./plugin-release.entity.ts";

/** Immutable executable build for one exact Minecraft/Paper lane. */
@Entity("plugin_release_targets")
@Index("UQ_plugin_release_targets_release_minecraft", ["releaseId", "minecraftVersion"], {
  unique: true,
})
@Index("UQ_plugin_release_targets_release_target", ["releaseId", "target"], { unique: true })
@Index("IDX_plugin_release_targets_minecraft_live", ["minecraftVersion", "withdrawnAt"])
export class PluginReleaseTarget {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "release_id", type: "uuid" })
  releaseId: string;

  @ManyToOne(() => PluginRelease, (release) => release.targets, { onDelete: "RESTRICT" })
  @JoinColumn({ name: "release_id" })
  release: Relation<PluginRelease>;

  @Column({ type: "varchar", length: 96 })
  target: string;

  @Column({ name: "minecraft_version", type: "varchar", length: 32 })
  minecraftVersion: string;

  @Column({ name: "required_java_version", type: "int" })
  requiredJavaVersion: number;

  @Column({ name: "paper_api_coordinate", type: "varchar", length: 255 })
  paperApiCoordinate: string;

  @Column({ name: "paper_build", type: "varchar", length: 64 })
  paperBuild: string;

  @Column({ name: "paper_server_sha256", type: "varchar", length: 64 })
  paperServerSha256: string;

  @Column({ name: "source_commit", type: "varchar", length: 64 })
  sourceCommit: string;

  @Column({ name: "jvm_source_sha256", type: "varchar", length: 64 })
  jvmSourceSha256: string;

  @Column({ name: "kernel_key", type: "varchar", length: 512 })
  kernelKey: string;

  @Column({ name: "kernel_sha256", type: "varchar", length: 64 })
  kernelSha256: string;

  @Column({ name: "kernel_size", type: "bigint" })
  kernelSize: string;

  @Column({ name: "certification_manifest_key", type: "varchar", length: 512, nullable: true })
  certificationManifestKey?: string | null;

  @Column({ name: "certification_manifest_sha256", type: "varchar", length: 64, nullable: true })
  certificationManifestSha256?: string | null;

  @Column({ name: "certification_kind", type: "varchar", length: 32 })
  certificationKind: PluginReleaseCertificationKind;

  @Column({ name: "certification_gates", type: "jsonb" })
  certificationGates: PluginReleaseCertificationGates;

  @Column({ name: "certified_at", type: "timestamptz", nullable: true })
  certifiedAt?: Date | null;

  @Column({ type: "jsonb" })
  artifacts: PluginReleaseArtifact[];

  @Column({ name: "pack_contributions", type: "jsonb", default: () => "'[]'::jsonb" })
  packContributions: PluginModulePackContribution[];

  @Column({ name: "withdrawn_at", type: "timestamptz", nullable: true })
  withdrawnAt?: Date | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;
}
