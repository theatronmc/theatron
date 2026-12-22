import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  Optional,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { UserService } from "./user.service.ts";
import { TokenService } from "./token.service.ts";
import { RefreshTokenService, ttlToMs, type GrantContext } from "./refresh-token.service.ts";
import { burnPasswordCompare, hashPassword, verifyPassword } from "engine/modules/identity/security/password.util.ts";
import type { AuthTokens, JwtPayload } from "engine/modules/identity/types/auth.types.ts";
import type { LoginDto } from "engine/modules/identity/dtos/login.dto.ts";
import { User } from "engine/modules/identity/database/entities/user.entity.ts";
import { recipientLanguage, type InterfaceLanguage } from "@apeyron-engineering/shared-types";
import { isProduction } from "engine/shared/environment/runtime.ts";
import { trimTrailingSlashes } from "engine/shared/string-edges.ts";

interface AuthMailer {
  sendPasswordReset(to: string, resetUrl: string, language: InterfaceLanguage): Promise<void>;
  sendVerificationEmail(to: string, verificationUrl: string, language: InterfaceLanguage): Promise<void>;
  sendPasswordChanged(to: string, language: InterfaceLanguage): Promise<void>;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  private readonly appUrl: string;

  readonly requireVerification: boolean;

  private readonly maxFailedLogins: number;
  private readonly lockoutMs: number;

  private readonly devLogLinks: boolean;

  constructor(
    private readonly users: UserService,
    private readonly tokens: TokenService,
    private readonly refreshTokens: RefreshTokenService,
    config: ConfigService,
    @Optional()
    @Inject("IEmailService")
    private readonly mailer?: AuthMailer,
  ) {
    const raw = trimTrailingSlashes((config.get<string>("auth.appUrl") || "").trim());
    if (!raw) {
      throw new Error(
        "No app URL configured. Set `auth.appUrl` in config/config.yml to the base URL " +
          "of the FRONTEND that serves /reset-password and /verify-email — not the " +
          "engine's own URL.",
      );
    }
    this.appUrl = raw;
    this.maxFailedLogins = Number(config.get("auth.maxFailedLogins") ?? 10);
    this.lockoutMs = ttlToMs(config.get<string>("auth.lockoutTtl") || "15m", 900_000);
    this.devLogLinks = config.get<boolean>("auth.devLogLinks") === true;
    this.requireVerification = config.get<boolean>("auth.requireEmailVerification") ?? !!this.mailer;
  }

  async login(dto: LoginDto, ctx: GrantContext = {}): Promise<AuthTokens> {
    const invalid = new UnauthorizedException("Invalid credentials");
    const user = await this.users.findByEmail(dto.email);

    if (!user || !user.passwordHash) {
      await burnPasswordCompare(dto.password);
      throw invalid;
    }
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      await burnPasswordCompare(dto.password);
      this.logger.warn({ event: "auth.login_locked_out", userId: user.id });
      throw invalid;
    }

    if (!(await verifyPassword(dto.password, user.passwordHash))) {
      await this.users.recordFailedLogin(user.id, this.maxFailedLogins, this.lockoutMs);
      throw invalid;
    }
    await this.users.clearFailedLogins(user.id);

    if (!user.active) throw invalid;
    if (this.requireVerification && !user.verified) {
      await this.sendVerification(user, "login-unverified");
      throw new ForbiddenException("Email not verified");
    }
    return this.issue(user, ctx);
  }

  async refresh(presented: string, ctx: GrantContext = {}): Promise<AuthTokens> {
    const rotated = await this.refreshTokens.rotate(presented, ctx);
    const user = await this.users.findById(rotated.userId);
    if (!user || !user.active) {
      await this.refreshTokens.revokeAllForUser(rotated.userId);
      throw new UnauthorizedException("Invalid refresh token");
    }
    if (this.requireVerification && !user.verified) {
      throw new UnauthorizedException("Invalid refresh token");
    }
    return this.sessionTokens(user, rotated.token);
  }

  async logout(presented: string | undefined): Promise<void> {
    if (presented) await this.refreshTokens.revoke(presented);
  }

  async revokeAllSessions(userId: string): Promise<number> {
    const revoked = await this.refreshTokens.revokeAllForUser(userId);
    this.logger.warn({ event: "auth.sessions_revoked", userId, revoked });
    return revoked;
  }

  async requestPasswordReset(email: string): Promise<void> {
    const user = await this.users.findByEmail(email);
    if (!user) return;
    this.dispatchPasswordReset(user);
  }

  private dispatchPasswordReset(user: User): void {
    void (async () => {
      try {
        const token = await this.tokens.signPasswordReset(user.id, user.passwordChangedAt);
        await this.deliverLink({
          user,
          url: `${this.appUrl}/reset-password?token=${token}`,
          send: (url) => this.requireMailer().sendPasswordReset(user.email, url, recipientLanguage(user.locale)),
          event: "auth.password_reset",
        });
      } catch (e) {
        this.logger.error({
          event: "auth.password_reset.dispatch_failed",
          userId: user.id,
          message: (e as Error).message,
        });
      }
    })();
  }

  async resetPassword(token: string, newPassword: string): Promise<void> {
    let payload: { sub?: string; type?: string; pwdAt?: number };
    try {
      payload = await this.tokens.verify(token);
    } catch {
      throw new BadRequestException("Invalid or expired reset token");
    }
    if (payload.type !== "password-reset" || !payload.sub) {
      throw new BadRequestException("Invalid reset token");
    }
    const user = await this.users.findByIdOrThrow(payload.sub);
    if (payload.pwdAt !== user.passwordChangedAt.getTime()) {
      throw new BadRequestException("Invalid or expired reset token");
    }

    const changed = await this.users.resetPasswordOnce(
      user.id,
      user.passwordChangedAt,
      await hashPassword(newPassword),
    );
    if (!changed) throw new BadRequestException("Invalid or expired reset token");
    const revoked = await this.refreshTokens.revokeAllForUser(user.id);
    await this.users.clearFailedLogins(user.id);
    this.logger.log({ event: "auth.password_reset_completed", userId: user.id, revoked });
    void this.notifyPasswordChanged(user);
  }

  async notifyPasswordChanged(user: User): Promise<void> {
    if (!this.mailer) return;
    try {
      await this.mailer.sendPasswordChanged(user.email, recipientLanguage(user.locale));
      this.logger.log({ event: "auth.password_changed.notified", userId: user.id });
    } catch (e) {
      this.logger.error({
        event: "auth.password_changed.notify_failed",
        userId: user.id,
        message: (e as Error).message,
      });
    }
  }

  async verifyEmail(token: string, ctx: GrantContext = {}): Promise<AuthTokens> {
    let payload: { sub?: string; type?: string };
    try {
      payload = await this.tokens.verify(token);
    } catch {
      throw new BadRequestException("Invalid or expired verification token");
    }
    if (payload.type !== "email-verify" || !payload.sub) {
      throw new BadRequestException("Invalid verification token");
    }
    const user = await this.users.findByIdOrThrow(payload.sub);
    if (!user.active) throw new UnauthorizedException("Invalid credentials");
    if (!(await this.users.verifyOnce(user.id))) {
      throw new BadRequestException("Invalid or expired verification token");
    }
    user.verified = true;
    return this.issue(user, ctx);
  }

  async resendVerification(email: string): Promise<void> {
    const user = await this.users.findByEmail(email);
    if (!user || user.verified) return;
    await this.sendVerification(user, "resend");
  }

  async sendVerification(
    user: User,
    reason: "registered" | "already-registered" | "resend" | "login-unverified",
  ): Promise<void> {
    if (user.verified) return;
    const token = await this.tokens.signEmailVerification(user.id);
    await this.deliverLink({
      user,
      url: `${this.appUrl}/verify-email?token=${token}`,
      send: (url) => this.requireMailer().sendVerificationEmail(user.email, url, recipientLanguage(user.locale)),
      event: `auth.email_verification.${reason}`,
    });
  }

  private async deliverLink(args: {
    user: User;
    url: string;
    send: (url: string) => Promise<void>;
    event: string;
  }): Promise<void> {
    if (this.mailer) {
      try {
        await args.send(args.url);
        this.logger.log({ event: `${args.event}.sent`, userId: args.user.id });
        return;
      } catch (e) {
        this.logger.error({
          event: `${args.event}.send_failed`,
          userId: args.user.id,
          message: (e as Error).message,
        });
      }
    } else {
      this.logger.warn({
        event: `${args.event}.no_mailer`,
        userId: args.user.id,
        message: "No mailer is configured (add the Email module) — the link could not be delivered.",
      });
    }
    if (!isProduction() && this.devLogLinks) {
      this.logger.warn(`[auth.devLogLinks] ${args.event} for ${args.user.id}: ${args.url}`);
    }
  }

  private requireMailer(): AuthMailer {
    if (!this.mailer) throw new Error("No mailer configured");
    return this.mailer;
  }

  issueSession(user: User, ctx: GrantContext = {}): Promise<AuthTokens> {
    return this.issue(user, ctx);
  }

  async authorizeDevice(userId: string, parentHash: string, ctx: GrantContext): Promise<AuthTokens> {
    const user = await this.users.findById(userId);
    if (!user?.active || (this.requireVerification && !user.verified)) {
      throw new UnauthorizedException("Account unavailable");
    }
    const grant = await this.refreshTokens.issueFromSession(userId, parentHash, ctx);
    return this.sessionTokens(user, grant.token);
  }

  private async sessionTokens(user: User, refreshToken: string): Promise<AuthTokens> {
    return {
      accessToken: await this.tokens.signAccess(this.claims(user)),
      refreshToken,
      locale: sessionLocale(user),
    };
  }

  private claims(user: User): JwtPayload {
    return { sub: user.id, email: user.email, role: user.role };
  }

  private async issue(user: User, ctx: GrantContext): Promise<AuthTokens> {
    const grant = await this.refreshTokens.issue(user.id, ctx);
    return this.sessionTokens(user, grant.token);
  }
}

function sessionLocale(user: User): AuthTokens["locale"] {
  return user.localeSetAt ? user.locale : null;
}
