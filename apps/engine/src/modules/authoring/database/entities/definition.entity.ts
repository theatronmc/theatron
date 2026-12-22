import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  type Relation,
} from "typeorm";
import { AuthoringScenario } from "./authoring-scenario.entity.ts";

@Entity("definitions")
@Index("IDX_definitions_tenant", ["tenantId"])
@Index("IDX_definitions_scenario", ["scenarioId"])
export class Definition {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @Column({ name: "scenario_id", type: "uuid" })
  scenarioId: string;

  @Column({ type: "varchar", length: 64 })
  kind: string;

  @Column({ type: "varchar", length: 120 })
  key: string;

  @Column({ type: "varchar", length: 160 })
  label: string;

  @Column({ name: "schema_version", type: "int" })
  schemaVersion: number;

  @Column({ type: "jsonb" })
  body: Record<string, unknown>;

  @Column({ name: "asset_hash", type: "char", length: 64, nullable: true })
  assetHash: string | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;

  @ManyToOne(() => AuthoringScenario, (s) => s.definitions, { onDelete: "CASCADE" })
  @JoinColumn({ name: "scenario_id" })
  scenario: Relation<AuthoringScenario>;
}
