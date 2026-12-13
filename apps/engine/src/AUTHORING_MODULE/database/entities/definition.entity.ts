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

/**
 * One authored piece of content — the atom of the whole model (ADR-0014, sprint 02).
 *
 * ## Why there is ONE table and not one per kind
 *
 * A `world`, a `gamemode`, an `npc`, a `quest` are all rows here, distinguished only by
 * `kind` and the shape of `body`. That is the entire point: adding a kind of content is
 * registering a zod schema on the engine, not creating a table, a repository, a controller
 * and a screen. The packager, the version validator and the web editor never learn a kind's
 * name — the moment one of them needs `switch (kind)`, the claim "you can author anything"
 * is broken.
 *
 * `body` is validated against the schema registered under `kind` at write time, and
 * `schema_version` records WHICH shape it was validated against — so a row written last
 * month is never silently re-judged against a newer schema at read time.
 *
 * ## `key`, not `id`, is how definitions refer to each other
 *
 * A quest that targets an NPC stores that NPC's `key`, never its UUID. A UUID is this
 * database's fact; a package must survive being exported and imported into another database,
 * where every UUID is different but every `key` is the same. Uniqueness is enforced on
 * `(scenario_id, kind, key)`.
 */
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

  /** The content kind. Validated by the registry, stored as a plain string (never an enum). */
  @Column({ type: "varchar", length: 64 })
  kind: string;

  /** Author-chosen, stable, unique within (scenario, kind). What other definitions reference. */
  @Column({ type: "varchar", length: 120 })
  key: string;

  @Column({ type: "varchar", length: 160 })
  label: string;

  @Column({ name: "schema_version", type: "int" })
  schemaVersion: number;

  @Column({ type: "jsonb" })
  body: Record<string, unknown>;

  /** Content hash of the asset this definition binds, when its kind uses one. */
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
