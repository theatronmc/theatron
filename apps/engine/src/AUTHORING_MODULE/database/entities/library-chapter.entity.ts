import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import type { PortableChapterDocument, ProductRequirement } from "@apeyron-engineering/shared-types";

/**
 * A chapter in the tenant's library (Sprint 153): a portable chapter document exported from one of
 * its servers, ready to install into another. One entry per distinct document.
 */
@Entity("library_chapters")
@Index("UQ_library_chapters_tenant_content", ["tenantId", "contentSha256"], { unique: true })
@Index("IDX_library_chapters_tenant_created", ["tenantId", "createdAt"])
export class LibraryChapter {
  @PrimaryGeneratedColumn("uuid") id: string;
  @Column({ name: "tenant_id", type: "uuid" }) tenantId: string;
  @Column({ type: "varchar", length: 160 }) label: string;
  @Column({ name: "page_count", type: "integer" }) pageCount: number;
  @Column({ type: "jsonb" }) requirements: ProductRequirement[];
  @Column({ type: "jsonb" }) document: PortableChapterDocument;
  @Column({ name: "content_sha256", type: "char", length: 64 }) contentSha256: string;
  @CreateDateColumn({ name: "created_at", type: "timestamptz" }) createdAt: Date;
}
