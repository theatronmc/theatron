import { Column, CreateDateColumn, Entity, PrimaryColumn } from "typeorm";

/** Never deleted with its source definition: retired keys cannot acquire a new identity. */
@Entity("item_key_reservations")
export class ItemKeyReservation {
  @PrimaryColumn({ name: "tenant_id", type: "uuid" }) tenantId: string;
  @PrimaryColumn({ name: "resource_key", type: "varchar", length: 129 })
  key: string;
  @Column({ name: "definition_id", type: "uuid" }) definitionId: string;
  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;
}
