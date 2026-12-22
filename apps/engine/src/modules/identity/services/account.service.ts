import { BadRequestException, Injectable, Logger, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { UserRepository } from "engine/modules/identity/database/repositories/user.repository.ts";
import { AccountEvents, LinkedAccounts } from "engine/modules/identity/ports/account-data.ts";
import { RefreshTokenRepository } from "engine/modules/identity/database/repositories/refresh-token.repository.ts";
import { AuthService } from "./auth.service.ts";
import type { GrantContext } from "./refresh-token.service.ts";
import type { InterfaceLanguage } from "@apeyron-engineering/shared-types";
import type { AuthTokens } from "engine/modules/identity/types/auth.types.ts";
import type { UpdateProfileDto } from "engine/modules/identity/dtos/update-profile.dto.ts";
import type { ChangePasswordDto } from "engine/modules/identity/dtos/change-password.dto.ts";
import { hashPassword, verifyPassword } from "engine/modules/identity/security/password.util.ts";
import { S3Service } from "engine/modules/s3";
import { PolicyHistory, type PolicyRecord } from "engine/modules/identity/ports/policy-history.ts";

export interface AccountProfile {
  id: string;
  email: string;
  name: string;
  role: string;
  verified: boolean;
  createdAt: Date;
  avatarUrl: string | null;
  hasPassword: boolean;
  providers: string[];
  locale: InterfaceLanguage;
  productEventsOptOut: boolean;
}

export interface AccountExport {
  exportedAt: string;
  profile: {
    id: string;
    email: string;
    name: string;
    role: string;
    verified: boolean;
    active: boolean;
    productEventsOptOut: boolean;
    createdAt: Date;
    updatedAt: Date;
  };
  oauthAccounts: Array<{
    provider: string;
    email: string | null;
    createdAt: Date;
  }>;
  sessions: Array<{
    createdAt: Date;
    lastUsedAt: Date | null;
    expiresAt: Date;
    revokedAt: Date | null;
    ip: string | null;
    userAgent: string | null;
  }>;
  policyAcceptances: PolicyRecord[];
  productEvents: Array<{
    name: string;
    props: Record<string, unknown>;
    tenantId: string | null;
    createdAt: Date;
  }>;
}

@Injectable()
export class AccountService {
  private readonly logger = new Logger(AccountService.name);

  constructor(
    private readonly users: UserRepository,
    private readonly oauthAccounts: LinkedAccounts,
    private readonly refreshTokens: RefreshTokenRepository,
    private readonly auth: AuthService,
    private readonly s3: S3Service,
    private readonly history: PolicyHistory,
    private readonly productEvents: AccountEvents,
  ) {}

  async getProfile(userId: string): Promise<AccountProfile> {
    const user = await this.users.findById(userId);
    if (!user) throw new NotFoundException("Account not found");
    const providers = (await this.oauthAccounts.findAllForUser(userId)).map((a) => a.provider);
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      verified: user.verified,
      createdAt: user.createdAt,
      avatarUrl: user.avatarUrl ?? null,
      hasPassword: typeof user.passwordHash === "string",
      providers,
      locale: user.locale,
      productEventsOptOut: user.productEventsOptOut,
    };
  }

  async updateProfile(userId: string, dto: UpdateProfileDto): Promise<AccountProfile> {
    const user = await this.users.findById(userId);
    if (!user) throw new NotFoundException("Account not found");

    if (dto.name !== undefined) {
      await this.users.updateName(userId, dto.name.trim());
    }

    if (dto.avatarUrl !== undefined) {
      const next = dto.avatarUrl;
      if (next !== null && !this.s3.extractKeyFromUrl(next)) {
        throw new BadRequestException("avatarUrl must be a URL returned by the asset uploader");
      }
      if (user.avatarUrl && user.avatarUrl !== next) {
        await this.s3.deleteByPublicUrl(user.avatarUrl).catch(() => {});
      }
      await this.users.updateAvatarUrl(userId, next);
    }

    if (dto.locale !== undefined) await this.users.setLocale(userId, dto.locale);

    if (dto.productEventsOptOut !== undefined) {
      await this.users.setProductEventsOptOut(userId, dto.productEventsOptOut);
      if (dto.productEventsOptOut) await this.productEvents.deleteAllForUser(userId);
    }

    return this.getProfile(userId);
  }

  async applyDetectedLocale(userId: string, locale: InterfaceLanguage): Promise<InterfaceLanguage> {
    const current = await this.users.setDetectedLocale(userId, locale);
    if (!current) throw new NotFoundException("Account not found");
    return current;
  }

  async changePassword(userId: string, dto: ChangePasswordDto, ctx: GrantContext = {}): Promise<AuthTokens> {
    const user = await this.users.findById(userId);
    if (!user) throw new NotFoundException("Account not found");
    if (!user.passwordHash) {
      throw new BadRequestException("This account has no password — set one through the password-reset email instead");
    }
    if (!(await verifyPassword(dto.currentPassword, user.passwordHash))) {
      throw new UnauthorizedException("Current password is incorrect");
    }

    await this.users.updatePassword(userId, await hashPassword(dto.newPassword));
    await this.refreshTokens.revokeAllForUser(userId);
    void this.auth.notifyPasswordChanged(user);
    return this.auth.issueSession(user, ctx);
  }

  async exportData(userId: string): Promise<AccountExport> {
    const user = await this.users.findById(userId);
    if (!user) throw new NotFoundException("Account not found");

    const [oauth, sessions, acceptances, events] = await Promise.all([
      this.oauthAccounts.findAllForUser(userId),
      this.refreshTokens.findAllForUser(userId),
      this.history.forUser(userId),
      this.productEvents.findAllForUser(userId),
    ]);

    return {
      exportedAt: new Date().toISOString(),
      profile: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        verified: user.verified,
        active: user.active,
        productEventsOptOut: user.productEventsOptOut,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
      oauthAccounts: oauth.map((a) => ({
        provider: a.provider,
        email: a.email,
        createdAt: a.createdAt,
      })),
      sessions: sessions.map((s) => ({
        createdAt: s.createdAt,
        lastUsedAt: s.lastUsedAt,
        expiresAt: s.expiresAt,
        revokedAt: s.revokedAt,
        ip: s.ip,
        userAgent: s.userAgent,
      })),
      policyAcceptances: acceptances,
      productEvents: events.map((e) => ({
        name: e.name,
        props: e.props,
        tenantId: e.tenantId,
        createdAt: e.createdAt,
      })),
    };
  }

  async deleteAccount(userId: string): Promise<void> {
    const user = await this.users.findById(userId);
    if (!user || !user.active) throw new NotFoundException("Account not found");

    if (user.avatarUrl) {
      await this.s3.deleteByPublicUrl(user.avatarUrl).catch(() => {});
    }
    await this.users.anonymize(userId);
    await this.oauthAccounts.deleteAllForUser(userId);
    await this.productEvents.deleteAllForUser(userId);
    await this.refreshTokens.revokeAllForUser(userId);

    this.logger.log(`account anonymised on erasure request: userId=${userId}`);
  }
}
