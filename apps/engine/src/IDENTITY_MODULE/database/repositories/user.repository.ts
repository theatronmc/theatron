import { ConflictException, Injectable } from "@nestjs/common";
import { DataSource, type EntityManager, Repository } from "typeorm";
import type { InterfaceLanguage } from "@apeyron-engineering/shared-types";
import { User } from "../entities/user.entity.ts";
/** Postgres unique-violation SQLSTATE. */
const UNIQUE_VIOLATION = "23505";

/**
 * Query logic lives here (services never touch Repository/DataSource directly).
 *
 * Every write is a NARROW, named mutation — `update({ id }, patch)`, never a whole-entity
 * read-modify-write. A `save(user)` of an entity loaded seconds earlier rewrites every
 * column, so a password reset would silently clobber a concurrent role change or
 * deactivation.
 */
@Injectable()
export class UserRepository extends Repository<User> {
  constructor(dataSource: DataSource) {
    super(User, dataSource.createEntityManager());
  }

  findByEmail(email: string): Promise<User | null> {
    return this.findOne({ where: { email: email.toLowerCase() } });
  }

  findById(id: string): Promise<User | null> {
    return this.findOne({ where: { id } });
  }

  /**
   * Insert a user, mapping the unique-email race to a 409 instead of letting the driver
   * error surface as a 500: two simultaneous registrations of the same address both pass
   * the pre-check, and exactly one wins the index.
   */
  async createUser(data: Partial<User>, manager: EntityManager = this.manager): Promise<User> {
    try {
      return await manager.save(this.create({ ...data, email: data.email?.toLowerCase() }));
    } catch (e) {
      if ((e as { code?: string }).code === UNIQUE_VIOLATION) {
        throw new ConflictException("Email already registered");
      }
      throw e;
    }
  }

  /**
   * Set a new password hash and stamp `passwordChangedAt` — which invalidates every
   * outstanding reset token for this user. Also clears the set-password gate.
   */
  async updatePassword(id: string, passwordHash: string): Promise<void> {
    await this.update(
      { id },
      { passwordHash, mustSetPassword: false, passwordChangedAt: new Date() },
    );
  }

  async verifyOnce(id: string): Promise<boolean> {
    const result = await this.update({ id, active: true, verified: false }, { verified: true });
    return result.affected === 1;
  }

  async resetPasswordOnce(id: string, revision: Date, passwordHash: string): Promise<boolean> {
    // The link carries milliseconds. Postgres may have stored a finer timestamp.
    const end = new Date(revision.getTime() + 1);
    const result = await this.createQueryBuilder()
      .update(User)
      .set({ passwordHash, mustSetPassword: false, passwordChangedAt: new Date(Math.max(Date.now(), end.getTime())) })
      .where("id = :id AND active AND password_changed_at >= :revision AND password_changed_at < :end", {
        id, revision, end,
      })
      .execute();
    return result.affected === 1;
  }

  /** Change the display name (also what seeds the personal tenant title at signup). */
  async updateName(id: string, name: string): Promise<void> {
    await this.update({ id }, { name });
  }

  /** Set or clear (null) the avatar URL. Validation that the URL is ours lives in the service. */
  async updateAvatarUrl(id: string, avatarUrl: string | null): Promise<void> {
    await this.update({ id }, { avatarUrl });
  }

  /** A language the person chose (or registered in): stamped, so detection never replaces it. */
  async setLocale(id: string, locale: InterfaceLanguage): Promise<void> {
    await this.update({ id }, { locale, localeSetAt: new Date() });
  }

  /**
   * A detected language, written only while the account still carries the migration's default
   * (ADR-0155 §9). One conditional UPDATE, so two devices signing in at once cannot both write.
   * Returns the language the account speaks afterwards.
   */
  async setDetectedLocale(id: string, locale: InterfaceLanguage): Promise<InterfaceLanguage | null> {
    await this.createQueryBuilder()
      .update(User)
      .set({ locale, localeSetAt: () => "now()" })
      .where("id = :id AND locale_set_at IS NULL", { id })
      .execute();
    const user = await this.findOne({ where: { id }, select: { id: true, locale: true } });
    return user?.locale ?? null;
  }

  async setProductEventsOptOut(id: string, optOut: boolean): Promise<void> {
    await this.update({ id }, { productEventsOptOut: optOut });
  }

  async setActive(id: string, active: boolean): Promise<void> {
    await this.update({ id }, { active });
  }

  /** Bump the failed-login counter, locking the account once the threshold is hit. */
  async recordFailedLogin(
    id: string,
    maxAttempts: number,
    lockoutMs: number,
  ): Promise<void> {
    const current = await this.findOne({
      where: { id },
      select: { id: true, failedLoginAttempts: true },
    });
    const attempts = (current?.failedLoginAttempts ?? 0) + 1;
    await this.update(
      { id },
      {
        failedLoginAttempts: attempts,
        ...(attempts >= maxAttempts
          ? { lockedUntil: new Date(Date.now() + lockoutMs) }
          : {}),
      },
    );
  }

  async clearFailedLogins(id: string): Promise<void> {
    await this.update({ id }, { failedLoginAttempts: 0, lockedUntil: null });
  }

  /**
   * Delete a user row by id. Used to roll back a just-created OAuth account when its tenant
   * provisioning fails, so a retry is not auto-linked into a tenantless session.
   */
  async deleteById(id: string): Promise<void> {
    await this.delete({ id });
  }

  /**
   * Preserve references to the account while scrubbing identifiers and disabling sign-in.
   * A unique .invalid address keeps the email constraint intact.
   */
  async anonymize(id: string): Promise<void> {
    await this.update(
      { id },
      {
        email: `deleted-${id}@deleted.invalid`,
        name: "Deleted user",
        passwordHash: null,
        avatarUrl: null,
        active: false,
        verified: false,
        mustSetPassword: false,
      },
    );
  }
}
