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

/**
 * A draft scenario: the mutable workspace an author edits (ADR-0014, sprint 02).
 *
 * This is what E1's `Scenario` becomes, minus the one thing that made it unportable. E1's
 * scenario carried a `server_id` and was edited in place on a live server; this one carries
 * no server at all. "Which server runs this" is a `Deployment`, in a different module — and
 * the reason that split is not merely tidy is that a draft has to be publishable into an
 * immutable package a stranger can run, and a stranger's machine has never heard of this
 * server.
 *
 * The draft is the ONLY mutable half of the model. Publishing snapshots it into a
 * `ScenarioVersion` that a database trigger then refuses to change.
 */
@Entity("authoring_scenarios")
@Index("IDX_authoring_scenarios_tenant", ["tenantId"])
@Index("UQ_authoring_scenarios_tenant_id_pair", ["tenantId", "id"], { unique: true })
export class AuthoringScenario {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  /** URL-safe, unique within the tenant. Becomes the package's `slug` — stable across versions. */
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
