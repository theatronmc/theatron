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

@Entity("plugin_releases")
@Index("UQ_plugin_releases_version_channel", ["version", "channel"], { unique: true })
@Index("IDX_plugin_releases_channel_released", ["channel", "releasedAt"])
export class PluginRelease {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "varchar", length: 64 })
  version: string;

  @Column({ type: "varchar", length: 16 })
  channel: ReleaseChannel;

  @Column({ name: "min_protocol", type: "int" })
  minProtocol: number;

  @Column({ name: "max_protocol", type: "int" })
  maxProtocol: number;

  @Column({ type: "text", nullable: true })
  changelog?: string | null;

  @Column({ type: "boolean", default: false })
  featured: boolean;

  @Column({ type: "boolean", default: false })
  mandatory: boolean;

  @Column({ name: "released_at", type: "timestamptz" })
  releasedAt: Date;

  @OneToMany("PluginReleaseTarget", (target: PluginReleaseTarget) => target.release, { cascade: ["insert"] })
  targets: Relation<PluginReleaseTarget[]>;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;
}
