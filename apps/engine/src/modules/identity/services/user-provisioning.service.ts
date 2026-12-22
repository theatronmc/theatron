import { ConflictException, Inject, Injectable, Logger, Optional } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import generator from "generate-password";
import { UserRepository } from "engine/modules/identity/database/repositories/user.repository.ts";
import { Role } from "engine/modules/identity/database/enums/role.enum.ts";
import { hashPassword } from "engine/modules/identity/security/password.util.ts";
import type { User } from "engine/modules/identity/database/entities/user.entity.ts";
import { recipientLanguage, type InterfaceLanguage } from "@apeyron-engineering/shared-types";

@Injectable()
export class UserProvisioningService {
  private readonly logger = new Logger(UserProvisioningService.name);

  constructor(
    private readonly users: UserRepository,
    @Optional() @Inject("IEmailService") private readonly email?: EmailPort,
  ) {}

  async provisionVerified(
    input: { email: string; name: string; password: string },
    manager: EntityManager,
  ): Promise<User> {
    return this.users.createUser(
      {
        email: input.email,
        name: input.name,
        passwordHash: await hashPassword(input.password),
        verified: true,
        active: true,
        role: Role.MEMBER,
      },
      manager,
    );
  }

  async provisionWithGeneratedPassword(input: { email: string; name: string; role?: Role }): Promise<User> {
    const email = input.email.trim().toLowerCase();
    if (await this.users.findByEmail(email)) {
      throw new ConflictException("An account with that email already exists.");
    }

    const password = generatePassword();
    const user = await this.users.createUser({
      email,
      name: input.name,
      passwordHash: await hashPassword(password),
      role: input.role ?? Role.MEMBER,
      verified: true,
      active: true,
    });

    try {
      await this.email?.sendAccountCreated(email, input.name, email, password, recipientLanguage(user.locale));
    } catch (err) {
      this.logger.error(
        `Account ${email} was created but its credentials email failed: ` +
          (err instanceof Error ? err.message : String(err)),
      );
    }

    this.logger.log(`Provisioned account ${email} (${user.id}).`);
    return user;
  }
}

interface EmailPort {
  sendAccountCreated(
    to: string,
    name: string,
    loginEmail: string,
    password: string,
    language: InterfaceLanguage,
  ): Promise<void>;
}

function generatePassword(): string {
  return generator.generate({
    length: 10,
    numbers: true,
    uppercase: true,
    lowercase: true,
    symbols: true,
    excludeSimilarCharacters: true,
    exclude: "!@#$%^&*()_+-=[]{}|;:,.<>?",
  });
}
