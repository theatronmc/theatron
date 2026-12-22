import { Injectable, NotFoundException } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import { UserRepository } from "engine/modules/identity/database/repositories/user.repository.ts";
import { User } from "engine/modules/identity/database/entities/user.entity.ts";

/**
 * Thin façade over UserRepository. Every write delegates to a NAMED repository method —
 * the service never composes `create`/`save` itself, so the SQL a mutation performs is
 * visible in one place and no caller can accidentally rewrite unrelated columns.
 */
@Injectable()
export class UserService {
  constructor(private readonly users: UserRepository) {}

  findByEmail(email: string): Promise<User | null> {
    return this.users.findByEmail(email);
  }

  findById(id: string): Promise<User | null> {
    return this.users.findById(id);
  }

  async findByIdOrThrow(id: string): Promise<User> {
    const user = await this.users.findById(id);
    if (!user) throw new NotFoundException("User not found");
    return user;
  }

  /** Inserts an account. Pass `manager` to do it inside a transaction the caller already holds. */
  create(data: Partial<User>, manager?: EntityManager): Promise<User> {
    return this.users.createUser(data, manager);
  }

  remove(id: string): Promise<void> {
    return this.users.deleteById(id);
  }

  updatePassword(id: string, passwordHash: string): Promise<void> {
    return this.users.updatePassword(id, passwordHash);
  }

  verifyOnce(id: string): Promise<boolean> {
    return this.users.verifyOnce(id);
  }

  resetPasswordOnce(id: string, revision: Date, passwordHash: string): Promise<boolean> {
    return this.users.resetPasswordOnce(id, revision, passwordHash);
  }

  setActive(id: string, active: boolean): Promise<void> {
    return this.users.setActive(id, active);
  }

  recordFailedLogin(id: string, maxAttempts: number, lockoutMs: number): Promise<void> {
    return this.users.recordFailedLogin(id, maxAttempts, lockoutMs);
  }

  clearFailedLogins(id: string): Promise<void> {
    return this.users.clearFailedLogins(id);
  }
}
