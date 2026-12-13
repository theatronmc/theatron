import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from "typeorm";

/** Persistent per-model idempotency boundary for Custom Item import batches. */
@Entity("item_import_receipts")
@Index("IDX_item_import_receipts_tenant", ["tenantId"])
export class ItemImportReceipt {
  @PrimaryColumn({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @PrimaryColumn({ name: "operation_id", type: "uuid" })
  operationId: string;

  @PrimaryColumn({ name: "model_id", type: "varchar", length: 512 })
  modelId: string;

  @Column({ name: "definition_id", type: "uuid" })
  definitionId: string;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;
}
