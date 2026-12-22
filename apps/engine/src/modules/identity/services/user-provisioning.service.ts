import { ConflictException, Inject, Injectable, Logger, Optional } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import generator from "generate-password";
import { UserRepository } from "engine/modules/identity/database/repositories/user.repository.ts";
import { Role } from "engine/modules/identity/database/enums/role.enum.ts";
import { hashPassword } from "engine/modules/identity/security/password.util.ts";
import type { User } from "engine/modules/identity/database/entities/user.entity.ts";
import { recipientLanguage, type InterfaceLanguage } from "@apeyron-engineering/shared-types";

/**
 * Provisioning an account FOR someone else — the flow behind "create a tenant and its
 * administrator in one step".
 *
 * It is deliberately not `POST /auth/register`: that path answers 202, signs nobody in,
 * and waits for the recipient to redeem an emailed verification link. Here an operator is
 * vouching for the address, so the account is created already verified and immediately
 * usable, and the generated password is mailed to it.
 *
 * NOTE ON THE PASSWORD: this mails a plaintext generated password, matching the behaviour
 * the predecessor shipped. `IEmailService.sendSetPassword` exists alongside it and is the
 * stronger flow — a one-time link the recipient uses to choose their own password, so no
 * secret ever sits in a mailbox. Switching is a two-line change here; it was not made
 * unilaterally because it changes what the customer receives.
 */
@Injectable()
export class UserProvisioningService {
  private readonly logger = new Logger(UserProvisioningService.name);

  constructor(
    private readonly users: UserRepository,
    // Optional for the same reason the rest of Identity treats it so: the Email module may
    // not be present in a given build.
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

  /**
   * Creates a verified, active account with a generated password and mails the
   * credentials. Idempotent it is NOT: a taken address is a conflict, because silently
   * returning the existing account would hand its tenant to whoever asked.
   */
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

    // The account exists either way: a mail failure must not roll back the tenant that was
    // just created around it. It is logged loudly so the operator can resend.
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

/** Only what this service needs from the Email module. */
interface EmailPort {
  sendAccountCreated(
    to: string,
    name: string,
    loginEmail: string,
    password: string,
    language: InterfaceLanguage,
  ): Promise<void>;
}

/**
 * The predecessor's settings, unchanged, so a provisioned password looks and types the
 * same as it always has. Look-alike glyphs are excluded because this one is read off a
 * screen and typed by hand, and that punctuation set because it survives copy-paste badly.
 */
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
