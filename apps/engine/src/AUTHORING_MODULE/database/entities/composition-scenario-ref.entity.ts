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
import { ScenarioVersion } from "./scenario-version.entity.ts";
import { ServerComposition } from "./server-composition.entity.ts";

@Entity("composition_scenario_refs")
@Index("IDX_composition_scenario_refs_tenant", ["tenantId"])
@Index("IDX_composition_scenario_refs_composition", ["compositionId"])
@Index("UQ_composition_scenario_refs_composition_version", ["compositionId", "scenarioVersionId"], {
  unique: true,
})
export class CompositionScenarioRef {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @Column({ name: "composition_id", type: "uuid" })
  compositionId: string;

  @Column({ name: "scenario_version_id", type: "uuid" })
  scenarioVersionId: string;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @ManyToOne(() => ServerComposition, { onDelete: "CASCADE" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "composition_id", referencedColumnName: "id" },
  ])
  composition: Relation<ServerComposition>;

  @ManyToOne(() => ScenarioVersion, { onDelete: "RESTRICT" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "scenario_version_id", referencedColumnName: "id" },
  ])
  scenarioVersion: Relation<ScenarioVersion>;
}
