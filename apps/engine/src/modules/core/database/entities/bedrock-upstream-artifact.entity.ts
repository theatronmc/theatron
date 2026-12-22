import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import type { BedrockUpstreamProject } from "@apeyron-engineering/shared-types";

export interface BedrockArtifactMetadata {
  javaVersion?: string;
  bedrockVersions?: string[];
  bedrockProtocol?: number;
  paperVersions?: string[];
}

@Entity("bedrock_upstream_artifacts")
@Index("UQ_bedrock_upstream_artifacts_build", ["project", "upstreamBuild"], { unique: true })
export class BedrockUpstreamArtifact {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "varchar", length: 16 })
  project: BedrockUpstreamProject;

  @Column({ name: "upstream_version", type: "varchar", length: 64 })
  upstreamVersion: string;

  @Column({ name: "upstream_build", type: "varchar", length: 64 })
  upstreamBuild: string;

  @Column({ name: "upstream_url", type: "text" })
  upstreamUrl: string;

  @Column({ name: "upstream_sha256", type: "varchar", length: 64 })
  upstreamSha256: string;

  @Column({ name: "upstream_published_at", type: "timestamptz" })
  upstreamPublishedAt: Date;

  @Column({ name: "size_bytes", type: "bigint" })
  sizeBytes: string;

  @Column({ name: "mirror_key", type: "varchar", length: 512, nullable: true })
  mirrorKey: string | null;

  @Column({ type: "boolean" })
  parseable: boolean;

  @Column({ name: "parse_error", type: "text", nullable: true })
  parseError: string | null;

  @Column({ type: "jsonb", default: () => "'{}'::jsonb" })
  metadata: BedrockArtifactMetadata;

  @Column({ name: "fetched_at", type: "timestamptz", default: () => "now()" })
  fetchedAt: Date;
}
