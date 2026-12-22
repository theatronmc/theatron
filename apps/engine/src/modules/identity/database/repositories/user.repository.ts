import { ConflictException, Injectable } from "@nestjs/common";
import { DataSource, type EntityManager, Repository } from "typeorm";
import type { InterfaceLanguage } from "@apeyron-engineering/shared-types";
import { User } from "engine/modules/identity/database/entities/user.entity.ts";
const UNIQUE_VIOLATION = "23505";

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

  async updatePassword(id: string, passwordHash: string): Promise<void> {
    await this.update({ id }, { passwordHash, mustSetPassword: false, passwordChangedAt: new Date() });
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
        id,
        revision,
        end,
      })
      .execute();
    return result.affected === 1;
  }

  async updateName(id: string, name: string): Promise<void> {
    await this.update({ id }, { name });
  }

  async updateAvatarUrl(id: string, avatarUrl: string | null): Promise<void> {
    await this.update({ id }, { avatarUrl });
  }

  async setLocale(id: string, locale: InterfaceLanguage): Promise<void> {
    await this.update({ id }, { locale, localeSetAt: new Date() });
  }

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

  async recordFailedLogin(id: string, maxAttempts: number, lockoutMs: number): Promise<void> {
    const current = await this.findOne({
      where: { id },
      select: { id: true, failedLoginAttempts: true },
    });
    const attempts = (current?.failedLoginAttempts ?? 0) + 1;
    await this.update(
      { id },
      {
        failedLoginAttempts: attempts,
        ...(attempts >= maxAttempts ? { lockedUntil: new Date(Date.now() + lockoutMs) } : {}),
      },
    );
  }

  async clearFailedLogins(id: string): Promise<void> {
    await this.update({ id }, { failedLoginAttempts: 0, lockedUntil: null });
  }

  async deleteById(id: string): Promise<void> {
    await this.delete({ id });
  }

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
