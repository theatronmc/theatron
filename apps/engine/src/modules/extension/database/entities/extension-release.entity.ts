import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import type {
  ExtensionManifest,
  ExtensionRelease as ReleaseEnvelope,
} from "@apeyron-engineering/shared-types/extensions";

@Entity("extension_releases")
@Index("UQ_extension_release_identity", ["extensionId", "version", "target"], { unique: true })
export class ExtensionRelease {
  @PrimaryGeneratedColumn("uuid") id: string;
  @Column({ name: "extension_id", type: "varchar", length: 128 }) extensionId: string;
  @Column({ type: "varchar", length: 64 }) version: string;
  @Column({ type: "varchar", length: 32 }) target: string;
  @Column({ type: "integer", name: "runtime_abi" }) runtimeAbi: number;
  @Column({ type: "varchar", length: 120 }) title: string;
  @Column({ type: "varchar", length: 2000 }) description: string;
  @Column({ type: "varchar", length: 16 }) visibility: "public";
  @Column({ type: "jsonb" }) manifest: ExtensionManifest;
  @Column({ type: "jsonb", name: "release_envelope" }) releaseEnvelope: ReleaseEnvelope;
  @Column({ type: "varchar", length: 64, name: "artifact_sha256" }) artifactSha256: string;
  @Column({ type: "integer", name: "artifact_size" }) artifactSize: number;
  @Column({ type: "varchar", length: 128, name: "artifact_key", select: false }) artifactKey: string;
  @Column({ type: "uuid", name: "admitted_by", select: false }) admittedBy: string;
  @CreateDateColumn({ name: "created_at" }) createdAt: Date;
  @Column({ type: "timestamptz", name: "withdrawn_at", nullable: true }) withdrawnAt: Date | null;
}
