import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import type {
  ExtensionManifest,
  ExtensionRelease as ReleaseEnvelope,
} from "@apeyron-engineering/shared-types/extensions";

/** The immutable catalog of first-party releases the release pipeline admitted. */
@Entity("extension_releases")
@Index("UQ_extension_release_identity", ["extensionId", "version", "target"], { unique: true })
export class ExtensionRelease {
  @PrimaryGeneratedColumn("uuid") id: string;
  @Column({ name: "extension_id", type: "varchar", length: 128 }) extensionId: string;
  @Column({ type: "varchar", length: 64 }) version: string;
  @Column({ type: "varchar", length: 32 }) target: string;
  /** The runtime ABI the jar was built for; a server receives only releases equal to its plugin's. */
  @Column({ type: "integer", name: "runtime_abi" }) runtimeAbi: number;
  @Column({ type: "varchar", length: 120 }) title: string;
  @Column({ type: "varchar", length: 2000 }) description: string;
  /** Always `public`: every release is a first-party one. The column stays only because it is NOT NULL. */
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
