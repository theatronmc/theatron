import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  type Relation,
} from "typeorm";
import type { Definition } from "./definition.entity.ts";

@Entity("authoring_scenarios")
@Index("IDX_authoring_scenarios_tenant", ["tenantId"])
@Index("UQ_authoring_scenarios_tenant_id_pair", ["tenantId", "id"], { unique: true })
export class AuthoringScenario {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @Column({ type: "varchar", length: 80 })
  slug: string;

  @Column({ type: "varchar", length: 160 })
  title: string;

  @Column({ type: "text", nullable: true })
  description: string | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;

  @OneToMany("Definition", (d: Definition) => d.scenario)
  definitions: Relation<Definition>[];
}
