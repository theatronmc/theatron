import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  type Relation,
} from "typeorm";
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
export class Placement {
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

  @Column({ type: "varchar", length: 64 })
  kind: string;

  @Column({ type: "varchar", length: 129 })
  key: string;

  @Column({ type: "varchar", length: 160 })
  label: string;

  @Column({ name: "schema_version", type: "int", default: 1 })
  schemaVersion: number;

  @Column({ type: "jsonb", default: () => "'{}'::jsonb" })
  body: Record<string, unknown>;

  @Column({ name: "authoring_metadata", type: "jsonb", default: () => "'{}'::jsonb" })
  authoringMetadata: Record<string, unknown>;

  @Column({ name: "lock_version", type: "int", default: 1 })
  lockVersion: number;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;

  @DeleteDateColumn({ name: "deleted_at", type: "timestamptz", nullable: true })
  deletedAt: Date | null;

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
