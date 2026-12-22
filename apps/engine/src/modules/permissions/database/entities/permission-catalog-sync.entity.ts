import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn } from "typeorm";

@Entity("permission_catalog_syncs")
@Index("IDX_permission_catalog_syncs_tenant", ["tenantId"])
@Index("UQ_permission_catalog_syncs_server", ["serverId"], { unique: true })
export class PermissionCatalogSync {
  @PrimaryColumn({ name: "sync_id", type: "uuid" }) syncId: string;
  @Column({ name: "tenant_id", type: "uuid" }) tenantId: string;
  @Column({ name: "server_id", type: "uuid" }) serverId: string;
  @Column({ name: "request_id", type: "uuid" }) requestId: string;
  @Column({ type: "varchar", length: 64 }) revision: string;
  @Column({ name: "total_items", type: "integer" }) totalItems: number;
  @Column({ name: "next_page_index", type: "integer", default: 0 }) nextPageIndex: number;
  @Column({ type: "jsonb", default: () => "'[]'::jsonb" }) items: Array<Record<string, unknown>>;
  @CreateDateColumn({ name: "created_at", type: "timestamptz" }) createdAt: Date;
  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" }) updatedAt: Date;
}
