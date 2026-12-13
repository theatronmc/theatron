import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";

/**
 * Workspaces own content. Users gain access through tenant_memberships.
 */
@Entity("tenants")
@Index("IDX_tenants_created_at", ["createdAt"])
export class Tenant {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column()
  name: string;

  // Index NAME is explicit and matches the migration. An unnamed `@Index({unique:true})`
  // gets a hashed TypeORM name, so the adopter's first `db:migration:generate` emits a
  // phantom drop/create pair against the hand-written `IDX_tenants_slug`.
  @Index("IDX_tenants_slug", { unique: true })
  @Column()
  slug: string;

  /**
   * Deactivation preserves rows and prevents memberships from opening a tenant frame.
   */
  @Column({ default: true })
  active: boolean;

  /** Workspace switch for Quentin's approved Server File Changes (ADR-0130). Gates the engine only. */
  @Column({ name: "server_file_changes_enabled", default: false })
  serverFileChangesEnabled: boolean;

  /**
   * The tenant's day boundary (Sprint 190.2, ADR-0144 §5): the streak's `localDay` is computed
   * from `now() AT TIME ZONE time_zone` in SQL, never in application code, so a check-in and its
   * `alreadyCheckedIn` read of the same instant never disagree. Validated IANA at every write
   * (`IsIanaTimeZone`), never trusted from a client value that skipped the DTO.
   */
  @Column({ name: "time_zone", default: "Europe/Rome" })
  timeZone: string;

  /**
   * When `time_zone` was last explicitly changed — NOT set by tenant creation. Nothing writes it
   * since Sprint 190.4 made the zone not user-editable (the PATCH route is gone); the column and
   * `TenantRepository.changeTimeZoneAfterCooldown` stay for a later owner decision.
   */
  @Column({ name: "time_zone_changed_at", type: "timestamptz", nullable: true })
  timeZoneChangedAt: Date | null;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
