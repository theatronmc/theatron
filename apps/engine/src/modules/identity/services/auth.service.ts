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

/**
 * Minimal mailer surface. Injected optionally so Identity doesn't hard-depend on Email
 * (a superset of the Email module's IEmailService — structurally compatible).
 */
interface AuthMailer {
  sendPasswordReset(to: string, resetUrl: string, language: InterfaceLanguage): Promise<void>;
  sendVerificationEmail(to: string, verificationUrl: string, language: InterfaceLanguage): Promise<void>;
  sendPasswordChanged(to: string, language: InterfaceLanguage): Promise<void>;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  /**
   * Where the FRONTEND lives — reset and verification links are frontend routes, not
   * engine routes. Resolved once at construction and validated: an empty `auth.appUrl`
   * used to yield a relative, unclickable link that failed silently in every reset email.
   */
  private readonly appUrl: string;

  /** Email verification gate. Defaults on when a mailer is wired, off otherwise. */
  readonly requireVerification: boolean;

  /** Failed-login lockout, from config.yml `auth.maxFailedLogins` / `auth.lockoutTtl`. */
  private readonly maxFailedLogins: number;
  private readonly lockoutMs: number;

  /** config.yml `auth.devLogLinks` — never honoured in production, see `logDevLink`. */
  private readonly devLogLinks: boolean;

  constructor(
    private readonly users: UserService,
    private readonly tokens: TokenService,
    private readonly refreshTokens: RefreshTokenService,
    config: ConfigService,
    // Provided by the Email module (string token) when it is present.
    @Optional()
    @Inject("IEmailService")
    private readonly mailer?: AuthMailer,
  ) {
    // config.yml `auth.appUrl` is the single source. There is deliberately no APP_URL
    // env override: ConfigService reads the YAML BEFORE process.env, so the env var only
    // ever appeared to work and silently lost to the committed file.
    const raw = trimTrailingSlashes((config.get<string>("auth.appUrl") || "").trim());
    if (!raw) {
      // Fail fast at boot rather than mailing dead links for months: an empty value used
      // to produce a RELATIVE "/reset-password?token=…" that no mail client can follow.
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
    // Unset means "on when a mailer is wired, off otherwise" — the sane default; an
    // explicit boolean in the YAML overrides it.
    this.requireVerification = config.get<boolean>("auth.requireEmailVerification") ?? !!this.mailer;
  }

  async login(dto: LoginDto, ctx: GrantContext = {}): Promise<AuthTokens> {
    const invalid = new UnauthorizedException("Invalid credentials");
    const user = await this.users.findByEmail(dto.email);

    // Absent user / passwordless account: still pay for one bcrypt compare, otherwise
    // the miss returns measurably faster and leaks which addresses exist.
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

  /**
   * Rotate a refresh grant. The presented secret is consumed and replaced; re-presenting
   * it revokes the whole chain (see RefreshTokenService). The user is re-loaded and
   * re-checked, so a deactivated account cannot keep minting access tokens.
   */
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

  /** Revoke the presented grant. Idempotent and silent — logout never 401s. */
  async logout(presented: string | undefined): Promise<void> {
    if (presented) await this.refreshTokens.revoke(presented);
  }

  /** Admin kill-switch: drop every live session for a user. */
  async revokeAllSessions(userId: string): Promise<number> {
    const revoked = await this.refreshTokens.revokeAllForUser(userId);
    this.logger.warn({ event: "auth.sessions_revoked", userId, revoked });
    return revoked;
  }

  /** Send a password-reset link. Silent on unknown email (don't leak existence). */
  async requestPasswordReset(email: string): Promise<void> {
    const user = await this.users.findByEmail(email);
    if (!user) return;
    // Dispatch OUT OF BAND. Awaiting the mail send here makes a request for a real address
    // take an SMTP round trip longer than one for an unknown address, and that latency delta
    // is the very existence oracle the silent miss-branch above exists to deny. Both branches
    // must return after nothing more than the lookup. `dispatchPasswordReset` never throws, so
    // the fire-and-forget cannot surface as an unhandled rejection.
    this.dispatchPasswordReset(user);
  }

  // ponytail: the send is detached, so it outlives the request and a pod shutdown mid-send can
  // orphan the reset link (no retry). Accepted — the deliberate cost of not awaiting SMTP (see
  // requestPasswordReset); a delivery guarantee wants an outbox, not warranted yet.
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
    // Single-use: the token is pinned to the password it was minted against.
    if (payload.pwdAt !== user.passwordChangedAt.getTime()) {
      throw new BadRequestException("Invalid or expired reset token");
    }

    const changed = await this.users.resetPasswordOnce(
      user.id,
      user.passwordChangedAt,
      await hashPassword(newPassword),
    );
    if (!changed) throw new BadRequestException("Invalid or expired reset token");
    // A password reset is the user's response to a compromise. Every outstanding refresh
    // grant dies with it; access tokens still expire on their own (`auth.accessTtl`).
    const revoked = await this.refreshTokens.revokeAllForUser(user.id);
    await this.users.clearFailedLogins(user.id);
    this.logger.log({ event: "auth.password_reset_completed", userId: user.id, revoked });
    // Tell the account its password moved — the out-of-band signal that lets the real owner
    // catch a reset they did not perform. Fire-and-forget: the reset has already committed, and
    // awaiting the SMTP round trip would block the 200 (a hung mailer would hang a *successful*
    // reset). notifyPasswordChanged swallows its own errors, so the detached promise never rejects.
    void this.notifyPasswordChanged(user);
  }

  /**
   * Send the "your password was changed" security notice. Shared by the emailed reset and the
   * authenticated change (AccountService) so both paths warn the owner identically.
   *
   * BEST-EFFORT and never awaited by callers (they `void` it): the password has already changed
   * by the time this runs, so a failed, absent, or slow mailer must neither fail the change nor
   * delay its response on an SMTP round trip. It swallows its own errors so the detached call
   * cannot reject.
   *
   * ponytail: like `dispatchPasswordReset`, this outlives the request, so a pod shutdown mid-send
   * can orphan the notice. Accepted for now — a delivery guarantee wants a transactional outbox
   * (or a drain-on-shutdown hook), more machinery than a best-effort security mail warrants at
   * this stage. Revisit if these mails become load-bearing.
   */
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

  /** Redeem a verification link. Proves email ownership, then signs the user in. */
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

  /** Re-send a verification link. Silent on unknown/already-verified addresses. */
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

  /**
   * Deliver a link that IS a credential.
   *
   * The URL is NEVER logged by default — it used to be written to the log on any mailer
   * failure, and unconditionally when the Email module was absent (the default), so every
   * reset link sat in the log as a live, replayable token. Logs record the user id and
   * the outcome, nothing more.
   *
   * For local development without the Email module there is an explicit opt-in,
   * config.yml `auth.devLogLinks: true`, which is ignored in production.
   */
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

  /**
   * Mint a session for an already-resolved user — the single entry the OAuth sign-in path
   * (`OAuthIdentityService`) uses so a Google login gets the exact same cookies, refresh
   * rotation and body echo as a password login. Password accounts never reach it; it does
   * NOT re-check credentials, because by construction its callers already authenticated the
   * user some other way (a verified provider identity).
   */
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

/** The language a session's cookie carries: the account's, once something decided it (ADR-0155 §9). */
function sessionLocale(user: User): AuthTokens["locale"] {
  return user.localeSetAt ? user.locale : null;
}
