import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import type { InterfaceLanguage } from "@apeyron-engineering/shared-types";
import { Role } from "engine/modules/identity/database/enums/role.enum.ts";

@Entity("users")
export class User {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Index("IDX_users_email", { unique: true })
  @Column()
  email: string;

  @Column({ type: "varchar" })
  name: string;

  @Column({ name: "password_hash", type: "varchar", nullable: true })
  passwordHash: string | null;

  @Column({ name: "avatar_url", type: "varchar", length: 1024, nullable: true })
  avatarUrl: string | null;

  @Column({ type: "varchar", default: Role.MEMBER })
  role: Role;

  @Column({ default: false })
  verified: boolean;

  @Column({ default: true })
  active: boolean;

  @Column({ name: "must_set_password", default: false })
  mustSetPassword: boolean;

  @Column({ name: "password_changed_at", type: "timestamptz", default: () => "now()" })
  passwordChangedAt: Date;

  @Column({ name: "failed_login_attempts", type: "int", default: 0 })
  failedLoginAttempts: number;

  @Column({ name: "locked_until", type: "timestamptz", nullable: true })
  lockedUntil: Date | null;

  @Column({ type: "varchar", length: 8, default: "en" })
  locale: InterfaceLanguage;

  @Column({ name: "locale_set_at", type: "timestamptz", nullable: true })
  localeSetAt: Date | null;

  @Column({ name: "product_events_opt_out", type: "boolean", default: false })
  productEventsOptOut: boolean;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
