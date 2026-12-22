import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from "typeorm";
import { AuthoredRecord } from "./authored-body.base.ts";
import { AuthoringScenario } from "./authoring-scenario.entity.ts";
import { ContentDefinition } from "./content-definition.entity.ts";
import { ServerComposition } from "./server-composition.entity.ts";

@Entity("placements")
@Index("IDX_placements_tenant", ["tenantId"])
@Index("IDX_placements_composition", ["compositionId"])
@Index("IDX_placements_scenario_draft", ["scenarioDraftId"])
@Index("UQ_placements_composition_key", ["compositionId", "key"], {
  unique: true,
  where: `"composition_id" IS NOT NULL`,
})
@Index("UQ_placements_scenario_draft_key", ["scenarioDraftId", "key"], {
  unique: true,
  where: `"scenario_draft_id" IS NOT NULL`,
})
export class Placement extends AuthoredRecord {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @Column({ name: "composition_id", type: "uuid", nullable: true })
  compositionId: string | null;

  @Column({ name: "scenario_draft_id", type: "uuid", nullable: true })
  scenarioDraftId: string | null;

  @Column({ name: "definition_id", type: "uuid", nullable: true })
  definitionId: string | null;

  @ManyToOne(() => ServerComposition, { onDelete: "CASCADE", nullable: true })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "composition_id", referencedColumnName: "id" },
  ])
  composition: Relation<ServerComposition> | null;

  @ManyToOne(() => AuthoringScenario, { onDelete: "CASCADE", nullable: true })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "scenario_draft_id", referencedColumnName: "id" },
  ])
  scenarioDraft: Relation<AuthoringScenario> | null;

  @ManyToOne(() => ContentDefinition, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "definition_id", referencedColumnName: "id" },
  ])
  definition: Relation<ContentDefinition> | null;
}
