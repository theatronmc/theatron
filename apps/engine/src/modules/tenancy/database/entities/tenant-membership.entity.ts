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
import { User } from "engine/modules/identity";
import { Tenant } from "./tenant.entity.ts";
import { TenantRole } from "engine/modules/tenancy/database/enums/tenant-role.enum.ts";

@Entity("tenant_memberships")
@Unique("UQ_tenant_memberships", ["userId", "tenantId"])
export class TenantMembership {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "user_id", type: "uuid" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id", foreignKeyConstraintName: "FK_tenant_memberships_user" })
  user: Relation<User>;

  // Explicit names match the migration; TypeORM's hashed defaults make `migration:generate` emit phantom drops.
  @Index("IDX_tenant_memberships_tenant")
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @ManyToOne(() => Tenant, { onDelete: "CASCADE" })
  @JoinColumn({
    name: "tenant_id",
    foreignKeyConstraintName: "FK_tenant_memberships_tenant",
  })
  tenant: Relation<Tenant>;

  @Column({ type: "varchar", default: TenantRole.MEMBER })
  role: TenantRole;

  @Column({ default: true })
  active: boolean;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
