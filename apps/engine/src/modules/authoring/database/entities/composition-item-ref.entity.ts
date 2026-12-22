import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
} from "typeorm";
import { ContentDefinition } from "./content-definition.entity.ts";
import { ServerComposition } from "./server-composition.entity.ts";

@Entity("composition_item_refs")
@Index("IDX_composition_item_refs_tenant", ["tenantId"])
@Index("UQ_composition_item_refs_composition_definition", ["compositionId", "definitionId"], { unique: true })
export class CompositionItemRef {
  @PrimaryGeneratedColumn("uuid") id: string;
  @Column({ name: "tenant_id", type: "uuid" }) tenantId: string;
  @Column({ name: "composition_id", type: "uuid" }) compositionId: string;
  @Column({ name: "definition_id", type: "uuid" }) definitionId: string;
  @CreateDateColumn({ name: "created_at", type: "timestamptz" }) createdAt: Date;

  @ManyToOne(() => ServerComposition, { onDelete: "CASCADE" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "composition_id", referencedColumnName: "id" },
  ])
  composition: Relation<ServerComposition>;

  @ManyToOne(() => ContentDefinition, { onDelete: "RESTRICT" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "definition_id", referencedColumnName: "id" },
  ])
  definition: Relation<ContentDefinition>;
}
