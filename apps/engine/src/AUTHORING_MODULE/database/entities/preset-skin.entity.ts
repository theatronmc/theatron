import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn } from "typeorm";
import type { PresetSkinModel } from "@apeyron-engineering/shared-types";

@Entity("preset_skins")
@Index("IDX_preset_skins_category", ["category"])
@Index("IDX_preset_skins_subcategory", ["subcategory"])
@Index("IDX_preset_skins_source_hash", ["sourceHash"], { unique: true })
export class PresetSkin {
  @PrimaryColumn({ type: "varchar", length: 160 }) key: string;
  @Column({ type: "varchar", length: 120 }) label: string;
  @Column({ type: "text", nullable: true }) description: string | null;
  @Column({ type: "varchar", length: 80 }) category: string;
  @Column({ type: "varchar", length: 80 }) subcategory: string;
  @Column({ type: "varchar", length: 16 }) model: PresetSkinModel;
  @Column({ name: "source_hash", type: "char", length: 64 }) sourceHash: string;
  @Column({ name: "source_storage_key", type: "varchar", length: 512 }) sourceStorageKey: string;
  @Column({ name: "thumbnail_hash", type: "char", length: 64 }) thumbnailHash: string;
  @Column({ name: "thumbnail_storage_key", type: "varchar", length: 512 }) thumbnailStorageKey: string;
  @Column({ name: "texture_value", type: "text" }) textureValue: string;
  @Column({ name: "texture_signature", type: "text" }) textureSignature: string;
  @Column({ name: "renderer_version", type: "varchar", length: 80 }) rendererVersion: string;
  @Column({ type: "boolean", default: true }) available: boolean;
  @CreateDateColumn({ name: "created_at", type: "timestamptz" }) createdAt: Date;
  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" }) updatedAt: Date;
}
