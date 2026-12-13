import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import type { BedrockUpstreamProject } from "@apeyron-engineering/shared-types";

/** What the sync pass could read about a build without a JVM (spike §1). */
export interface BedrockArtifactMetadata {
  /** Geyser only: the Java version its client speaks, from `MinecraftCodec.class`. */
  javaVersion?: string;
  /** Geyser only: the Bedrock versions it accepts, oldest first, from `GameProtocol.class`. */
  bedrockVersions?: string[];
  /** Geyser only: the newest Bedrock protocol it references. */
  bedrockProtocol?: number;
  /** ViaVersion/ViaBackwards: Hangar's `platformDependencies.PAPER`, the server versions it runs on. */
  paperVersions?: string[];
}

/**
 * One verified upstream build of a Bedrock Provider Set member (ADR-0147 §2) — a PLATFORM-GLOBAL,
 * append-only catalog row, reached through a plain repository like the plugin release catalog.
 * The upstream sha256 was checked against the streamed bytes before the row was written; Geyser and
 * Floodgate also sit on the private mirror under `mirrorKey`, the GPLv3 Via projects never do.
 * Exception: a GeyserMC build superseded within the pass that found it is recorded from its
 * catalog entry alone (`parseable = false`, `parseError = "skipped: superseded before ingestion"`,
 * no bytes, no mirror) — an audit and slow-lane fact, never a Set member.
 */
@Entity("bedrock_upstream_artifacts")
@Index("UQ_bedrock_upstream_artifacts_build", ["project", "upstreamBuild"], { unique: true })
export class BedrockUpstreamArtifact {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "varchar", length: 16 })
  project: BedrockUpstreamProject;

  @Column({ name: "upstream_version", type: "varchar", length: 64 })
  upstreamVersion: string;

  /** GeyserMC's build number (global per project); for Hangar projects the version name. */
  @Column({ name: "upstream_build", type: "varchar", length: 64 })
  upstreamBuild: string;

  /** Where the bytes came from; for the Via projects also where the plugin fetches them. */
  @Column({ name: "upstream_url", type: "text" })
  upstreamUrl: string;

  @Column({ name: "upstream_sha256", type: "varchar", length: 64 })
  upstreamSha256: string;

  /** Upstream's own publish time: the slow-lane rule waits on it, never on our clock of fetching. */
  @Column({ name: "upstream_published_at", type: "timestamptz" })
  upstreamPublishedAt: Date;

  @Column({ name: "size_bytes", type: "bigint" })
  sizeBytes: string;

  @Column({ name: "mirror_key", type: "varchar", length: 512, nullable: true })
  mirrorKey: string | null;

  /** `false` for a Geyser build whose versions could not be read, or a skipped GeyserMC build. */
  @Column({ type: "boolean" })
  parseable: boolean;

  @Column({ name: "parse_error", type: "text", nullable: true })
  parseError: string | null;

  @Column({ type: "jsonb", default: () => "'{}'::jsonb" })
  metadata: BedrockArtifactMetadata;

  @Column({ name: "fetched_at", type: "timestamptz", default: () => "now()" })
  fetchedAt: Date;
}
