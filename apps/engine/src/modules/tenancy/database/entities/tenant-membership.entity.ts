import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
  Unique,
  UpdateDateColumn,
} from "typeorm";
import { Tenant } from "./tenant.entity.ts";
import { TenantRole } from "engine/modules/tenancy/database/enums/tenant-role.enum.ts";

/**
 * The authorization edge between a User and a Tenant, and the reason `X-Tenant-Id` is no
 * longer a self-service authorization grant: `TenantMiddleware` resolves the request's
 * tenant from these rows, so a header naming a tenant you have no row for opens nothing.
 *
 * One row per (user, tenant) — the UNIQUE constraint is what makes "am I a member?" a
 * single index probe. No standalone user_id index: `UQ_tenant_memberships
 * (user_id, tenant_id)` already backs a btree whose LEFT PREFIX serves the per-request
 * "memberships of this user" lookup. The reverse direction (members of a tenant) gets
 * its own index.
 */
@Entity("tenant_memberships")
@Unique("UQ_tenant_memberships", ["userId", "tenantId"])
export class TenantMembership {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "user_id", type: "uuid" })
  userId: string;

  // `user_id` above has no `@ManyToOne(() => User)`: Tenancy must not import Identity's
  // entity (the module boundary allows the auth decorators, not the data model). The FK
  // to `users` is declared in the migration instead — the DB still enforces it.
  //
  // Index + FK constraint NAMES are explicit and match the migration: TypeORM otherwise
  // invents hashed ones, and the adopter's first `db:migration:generate` emits a phantom
  // drop/create pair for each.
  @Index("IDX_tenant_memberships_tenant")
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @ManyToOne(() => Tenant, { onDelete: "CASCADE" })
  @JoinColumn({
    name: "tenant_id",
    foreignKeyConstraintName: "FK_tenant_memberships_tenant",
  })
  tenant: Relation<Tenant>;

  /** Authority INSIDE this tenant. Unrelated to the platform role on the access token. */
  @Column({ type: "varchar", default: TenantRole.MEMBER })
  role: TenantRole;

  /**
   * Revocation without deletion. Resolution only ever considers `active` rows, so
   * flipping this to false ends the user's access to the tenant on their NEXT request —
   * the membership is re-read per request and never cached across requests.
   */
  @Column({ default: true })
  active: boolean;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
