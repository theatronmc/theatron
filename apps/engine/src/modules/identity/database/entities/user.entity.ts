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

  /** bcrypt hash; null for externally-provisioned users who must set a password. */
  @Column({ name: "password_hash", type: "varchar", nullable: true })
  passwordHash: string | null;

  /**
   * Public URL of the account avatar, or null for the initial-letter fallback. Always an
   * object in OUR S3 (uploaded through the authoring uploader, then persisted here); never a
   * third-party URL — the write path checks it resolves to the configured S3 base.
   */
  @Column({ name: "avatar_url", type: "varchar", length: 1024, nullable: true })
  avatarUrl: string | null;

  @Column({ type: "varchar", default: Role.MEMBER })
  role: Role;

  /**
   * Email ownership proven (via the verification link). Enforced at login when
   * AUTH_REQUIRE_EMAIL_VERIFICATION is on — it is NOT a decorative column.
   */
  @Column({ default: false })
  verified: boolean;

  @Column({ default: true })
  active: boolean;

  @Column({ name: "must_set_password", default: false })
  mustSetPassword: boolean;

  /**
   * When the password last changed. Stamped into every password-reset token as `pwdAt`
   * and re-checked at redeem, which makes reset tokens SINGLE-USE: once a reset lands,
   * every token minted before it (including the one just spent) stops matching.
   */
  @Column({ name: "password_changed_at", type: "timestamptz", default: () => "now()" })
  passwordChangedAt: Date;

  /** Consecutive failed logins; reset on success. Feeds the per-account lockout. */
  @Column({ name: "failed_login_attempts", type: "int", default: 0 })
  failedLoginAttempts: number;

  /** Set while the account is locked out after too many failed logins. */
  @Column({ name: "locked_until", type: "timestamptz", nullable: true })
  lockedUntil: Date | null;

  /** The Interface Language (ADR-0155): screens and transactional emails speak it. */
  @Column({ type: "varchar", length: 8, default: "en" })
  locale: InterfaceLanguage;

  /**
   * When a registration, a sign-in's detection or the picker set `locale`; null while it is only the
   * migration's default, which the next sign-in that detected a language replaces once.
   */
  @Column({ name: "locale_set_at", type: "timestamptz", nullable: true })
  localeSetAt: Date | null;

  /** The user objected to Product Events (GDPR art. 21): the engine drops their events. */
  @Column({ name: "product_events_opt_out", type: "boolean", default: false })
  productEventsOptOut: boolean;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
