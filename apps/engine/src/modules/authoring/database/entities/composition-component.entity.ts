import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from "typeorm";
import { AuthoredRecord } from "./authored-body.base.ts";
import { ServerComposition } from "./server-composition.entity.ts";

@Entity("composition_components")
@Index("IDX_composition_components_tenant", ["tenantId"])
@Index("IDX_composition_components_composition", ["compositionId"])
@Index("UQ_composition_components_composition_key", ["compositionId", "key"], { unique: true })
@Index("UQ_composition_components_one_flow_book", ["compositionId"], {
  unique: true,
  where: `"kind" = 'flow-book'`,
})
export class CompositionComponent extends AuthoredRecord {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @Column({ name: "composition_id", type: "uuid" })
  compositionId: string;

  @ManyToOne(() => ServerComposition, { onDelete: "CASCADE" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "composition_id", referencedColumnName: "id" },
  ])
  composition: Relation<ServerComposition>;
}
