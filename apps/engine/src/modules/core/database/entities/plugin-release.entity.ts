import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  type Relation,
} from "typeorm";
import type { ReleaseChannel } from "@apeyron-engineering/shared-types";
import type { PluginReleaseTarget } from "./plugin-release-target.entity.ts";

/**
 * All tenants share an immutable catalog. Only server selection is tenant-scoped.
 * Withdraw a build by setting yanked_at. Never replace the artifact for a version and channel.
 */
@Entity("plugin_releases")
@Index("UQ_plugin_releases_version_channel", ["version", "channel"], { unique: true })
@Index("IDX_plugin_releases_channel_released", ["channel", "releasedAt"])
export class PluginRelease {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  /**
   * The exact SemVer as published: `0.2.0`, `0.2.0-beta.1`, `0.2.0-build.4213`. NEVER a
   * range — the ecosystem stores enumerated exact versions and expands ranges in the UI.
   */
  @Column({ type: "varchar", length: 64 })
  version: string;

  /** `release` | `beta` | `alpha`. Validated at the DTO against `RELEASE_CHANNELS`. */
  @Column({ type: "varchar", length: 16 })
  channel: ReleaseChannel;

  /**
   * The `GATEWAY_PROTOCOL_VERSION` compatibility window this jar speaks (both may equal the
   * current `1`). This is the WIRE compat axis, orthogonal to the MC version.
   */
  @Column({ name: "min_protocol", type: "int" })
  minProtocol: number;

  @Column({ name: "max_protocol", type: "int" })
  maxProtocol: number;

  @Column({ type: "text", nullable: true })
  changelog?: string | null;

  /** The recommended build, independent of recency (Modrinth `featured` / Hangar `PINNED`). */
  @Column({ type: "boolean", default: false })
  featured: boolean;

  /** An update the operator should not skip (messaging only in sprint 20; no forced apply). */
  @Column({ type: "boolean", default: false })
  mandatory: boolean;

  /** The ordering the operator sees (newest-first listings sort on this). */
  @Column({ name: "released_at", type: "timestamptz" })
  releasedAt: Date;

  @OneToMany("PluginReleaseTarget", (target: PluginReleaseTarget) => target.release, { cascade: ["insert"] })
  targets: Relation<PluginReleaseTarget[]>;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;
}
