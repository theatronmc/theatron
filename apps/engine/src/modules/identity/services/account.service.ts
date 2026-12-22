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

/** The read model behind `GET /auth/me/profile` — everything a settings page shows. */
export interface AccountProfile {
  id: string;
  email: string;
  name: string;
  role: string;
  verified: boolean;
  createdAt: Date;
  avatarUrl: string | null;
  /** False for OAuth-only accounts — they set a password through the reset flow, not change it. */
  hasPassword: boolean;
  /** Providers linked to this account (e.g. ["google"]). */
  providers: string[];
  /** The Interface Language (ADR-0155). */
  locale: InterfaceLanguage;
  /** The user objected to Product Events (ADR-0157): the engine records none of theirs. */
  productEventsOptOut: boolean;
}

/** The machine-readable dump handed back for a GDPR art. 15/20 request. */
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
    // For re-issuing the caller's own session after a password change (Account → Auth is a
    // one-way dependency; AuthService does not know about AccountService).
    private readonly auth: AuthService,
    // @Global S3 module — used only to VALIDATE an avatar URL is ours and to clean up the old
    // object on replace. The upload itself happens through the authoring uploader, not here.
    private readonly s3: S3Service,
    private readonly history: PolicyHistory,
    private readonly productEvents: AccountEvents,
  ) {}

  /** The full profile a settings page renders. */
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
      hasPassword: user.passwordHash !== null && user.passwordHash !== undefined,
      providers,
      locale: user.locale,
      productEventsOptOut: user.productEventsOptOut,
    };
  }

  /**
   * Update the editable profile fields (`productEventsOptOut` included, ADR-0157). `name` is trimmed; `avatarUrl` is checked to resolve
   * to OUR S3 base (so the column can never point at a third-party image) and, when it changes
   * or is cleared, the previous object is best-effort deleted so avatars do not accumulate.
   */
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
        // Best-effort: a failed cleanup must not fail the profile update. Orphaned avatars are
        // a storage-hygiene concern, not a correctness one.
        await this.s3.deleteByPublicUrl(user.avatarUrl).catch(() => {});
      }
      await this.users.updateAvatarUrl(userId, next);
    }

    if (dto.locale !== undefined) await this.users.setLocale(userId, dto.locale);

    // An objection (GDPR art. 21) takes effect at once: the flag stops new events and what was
    // recorded goes with it. Switching back on only resumes recording.
    if (dto.productEventsOptOut !== undefined) {
      await this.users.setProductEventsOptOut(userId, dto.productEventsOptOut);
      if (dto.productEventsOptOut) await this.productEvents.deleteAllForUser(userId);
    }

    return this.getProfile(userId);
  }

  /**
   * A language a client detected from the system after sign-in (ADR-0155 §9). It replaces only the
   * migration's default; a language the person registered in or chose is kept. Returns the
   * language the account speaks afterwards.
   */
  async applyDetectedLocale(userId: string, locale: InterfaceLanguage): Promise<InterfaceLanguage> {
    const current = await this.users.setDetectedLocale(userId, locale);
    if (!current) throw new NotFoundException("Account not found");
    return current;
  }

  /**
   * Authenticated password change (distinct from the emailed reset). Verifies the current
   * password, rejects OAuth-only accounts (they have none — they set one via the reset flow),
   * writes the new hash, then revokes every existing session and issues a FRESH one for the
   * caller: changing your password signs out your other devices but keeps you here. The
   * controller sets the returned tokens as cookies.
   */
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
    // Revoke everything, THEN mint a new session for the caller. Order matters: the new grant
    // must not be caught by the revoke-all it triggered.
    await this.refreshTokens.revokeAllForUser(userId);
    // Same out-of-band "your password was changed" notice a reset sends — this is just the
    // other way the password moves. Fire-and-forget (it is best-effort inside AuthService): the
    // change has committed, so the caller's response must not wait on an SMTP round trip.
    void this.auth.notifyPasswordChanged(user);
    return this.auth.issueSession(user, ctx);
  }

  /** Assemble everything we hold about the user into one machine-readable object. */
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
      // The refresh SECRET is never stored, so this is metadata only — the same ip/user-agent
      // attribution the privacy notice describes, which the subject is entitled to see.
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
      // ponytail: the compliance CONSENT ledger and tenant memberships are not in this dump
      // yet — no consent rows are written anywhere in the product today, and memberships are
      // already visible in-app. Add both here when a flow starts writing them.
    };
  }

  /**
   * Soft-delete (anonymise) the account: scrub the user identifiers, sever provider links, and
   * revoke every session so the fail-closed guards refuse it immediately. Irreversible from
   * the user's side by design; the append-only acceptance ledger is deliberately NOT touched.
   */
  async deleteAccount(userId: string): Promise<void> {
    const user = await this.users.findById(userId);
    if (!user || !user.active) throw new NotFoundException("Account not found");

    // Delete the avatar OBJECT too — anonymize() clears the URL column, but the image itself
    // (a face, the most sensitive field on the row) must not survive an art. 17 erasure.
    // Best-effort: a failed storage delete must not block closing the account.
    if (user.avatarUrl) {
      await this.s3.deleteByPublicUrl(user.avatarUrl).catch(() => {});
    }
    await this.users.anonymize(userId);
    await this.oauthAccounts.deleteAllForUser(userId);
    await this.productEvents.deleteAllForUser(userId);
    await this.refreshTokens.revokeAllForUser(userId);

    // The erasure itself is an accountable event (art. 5(2)); the id here records WHICH
    // account was erased, which is the point of the log line.
    this.logger.log(`account anonymised on erasure request: userId=${userId}`);
  }
}
