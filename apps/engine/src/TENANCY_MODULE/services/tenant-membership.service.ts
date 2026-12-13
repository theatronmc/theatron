import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { TenantMembershipRepository } from "../database/repositories/tenant-membership.repository.ts";
import { TenantContextService } from "../context/tenant-context.service.ts";
import {
  TenantRole,
  tenantRoleAtLeast,
  tenantRoleOutranks,
} from "../database/enums/tenant-role.enum.ts";
import { UserProvisioningService } from "../../IDENTITY_MODULE/services/user-provisioning.service.ts";
import type { EntityManager } from "typeorm";
import { PendingMember } from "../ports/pending-member.ts";
import { USAGE_POLICY, type UsagePolicy } from "../limits/tenant-limits.port.ts";
import type { MemberPage, MemberSummary, TenantPage } from "../tenancy.types.ts";

/** What the middleware needs to open (or refuse to open) the request's tenant frame. */
export interface ResolvedTenant {
  tenantId: string | null;
  role?: TenantRole;
}

@Injectable()
export class TenantMembershipService {
  constructor(
    private readonly memberships: TenantMembershipRepository,
    private readonly ctx: TenantContextService,
    // The same service `TenantService` uses to create a tenant's first administrator —
    // adding a colleague is the same act, one level down.
    private readonly provisioning: UserProvisioningService,
    @Inject(USAGE_POLICY) private readonly limits: UsagePolicy,
    @Optional() private readonly pending?: PendingMember,
  ) {}

  /**
   * PRINCIPAL-FIRST TENANT RESOLUTION (ADR-0007 §2) — the security boundary of this
   * module. Called once per request by `TenantMiddleware`, for authenticated
   * non-platform principals only.
   *
   *  - exactly one active membership → that tenant, no header needed;
   *  - several → the `X-Tenant-Id` header PICKS among them, and only among them;
   *  - a header naming a tenant the principal has no active membership for → 403. Not
   *    "ignored": silently falling back to another tenant would serve data the caller
   *    did not ask for, and returning 404-vs-403 by tenant existence would leak the
   *    directory;
   *  - none → `null`, i.e. no tenant frame. Tenant-scoped routes then 403 via
   *    `TenantGuard` / `requireTenantId()`.
   *
   * The header is therefore a SELECTOR among rows the database already grants, never a
   * grant in itself.
   */
  async resolveForRequest(
    userId: string,
    requestedTenantId: string | null,
  ): Promise<ResolvedTenant> {
    const memberships = await this.memberships.findActiveForUserAcrossTenants(userId);
    if (requestedTenantId) {
      const match = memberships.find((m) => m.tenantId === requestedTenantId);
      if (!match) {
        throw new ForbiddenException("You are not a member of the requested tenant.");
      }
      return { tenantId: match.tenantId, role: match.role };
    }
    if (memberships.length === 1) {
      const only = memberships[0]!;
      return { tenantId: only.tenantId, role: only.role };
    }
    // Zero memberships, or several with no choice expressed: no frame. A default pick
    // would be a guess, and guessing which tenant a write lands in is worse than a 403.
    return { tenantId: null };
  }

  /** The tenants a user belongs to — the ONLY tenant listing a non-platform caller gets. */
  async listForUser(
    userId: string,
    limit: number,
    offset: number,
    search?: string,
  ): Promise<TenantPage> {
    const [rows, total] = await this.memberships.findActiveForUserPageAcrossTenants(
      userId,
      limit,
      offset,
      search,
    );
    return {
      items: rows.map((m) => ({
        id: m.tenantId,
        name: m.tenant.name,
        slug: m.tenant.slug,
        role: m.role,
        active: m.tenant.active,
        createdAt: m.tenant.createdAt,
      })),
      total,
      limit,
      offset,
    };
  }

  /** Members of the CURRENT tenant. Scoped by the seam; requires a tenant frame. */
  async listMembers(
    limit: number,
    offset: number,
    search?: string,
  ): Promise<MemberPage> {
    this.ctx.requireTenantId();
    const { rows, total } = await this.memberships.listMembersWithIdentity(
      limit,
      offset,
      search,
    );
    return {
      items: rows.map(({ membership, email, name }) =>
        toMemberSummary(membership, email, name),
      ),
      total,
      limit,
      offset,
    };
  }

  /**
   * Grant a role in the current tenant, provisioning the account first when the caller
   * described a person instead of naming a uuid.
   *
   * The provisioning branch is deliberately NOT idempotent on a taken address: handing an
   * existing account to whoever typed its email is how a tenant acquires someone else's
   * user. `UserProvisioningService` answers 409 there, and this passes it through.
   */
  async addMember(input: {
    userId?: string;
    email?: string;
    name?: string;
    role?: TenantRole;
  }): Promise<MemberSummary> {
    this.assertCanAdminister();
    // Plan gate BEFORE any provisioning, so a Free tenant at its cap never mints an orphan
    // account. Best-effort here (unlocked); the insert below re-checks under the tenant's
    // limits lock, which is the check that actually holds under a race.
    await this.limits.assertBelow("collaborators.max", await this.memberships.countActiveCollaborators());
    const role = input.role ?? TenantRole.MEMBER;

    // Validate the body SHAPE first, so a malformed request gets a 400 rather than the role
    // cap's 403 (the request is wrong regardless of the role asked for).
    if (input.userId && input.email) {
      throw new BadRequestException(
        "Name an existing user by `userId`, or provision one with `email` — not both.",
      );
    }

    // Then cap the granted role to what the caller may hand out — and BEFORE provisioning an
    // account, so an ADMIN asking for OWNER/ADMIN fails without a user row being created first.
    this.assertCanAssign(role);

    const account = input.userId ?? await this.newMember(input.email, input.name);
    const created = await this.memberships.addMember(account, role, (collaborators, manager) =>
      this.limits.assertBelow("collaborators.max", collaborators, manager),
    );
    return toMemberSummary(created);
  }

  private async newMember(email?: string, name?: string) {
    if (!email) throw new BadRequestException("Either `userId` or `email` is required.");
    const input = { email, name: name?.trim() || email };
    const pending = this.pending;
    if (pending) return (manager: EntityManager) => pending.create(input, manager);
    return (await this.provisioning.provisionWithGeneratedPassword(input)).id;
  }

  /**
   * Change a membership's role, its active flag, or both.
   *
   * REACTIVATION lives here rather than on a route of its own: `DELETE` deactivates, and
   * before this the only way back was re-adding the user — which answers 409, because the
   * row is still there. The member screen's `Attiva` button had nothing to call.
   */
  async updateMember(
    userId: string,
    patch: { role?: TenantRole; active?: boolean },
  ): Promise<void> {
    this.assertCanAdminister();
    if (patch.role === undefined && patch.active === undefined) {
      throw new BadRequestException("Nothing to update: send `role`, `active`, or both.");
    }
    await this.assertCanManageTarget(userId);

    if (patch.role !== undefined) {
      this.assertCanAssign(patch.role);
      await this.assertNotLastOwner(userId, patch.role);
      const affected = await this.memberships.setMemberRole(userId, patch.role);
      if (affected === 0) throw new BadRequestException("Not a member of this tenant");
    }

    if (patch.active !== undefined) {
      // Deactivating through this route must respect the same invariant `removeMember`
      // does — otherwise `PATCH { active: false }` is a way around it.
      if (!patch.active) await this.assertNotLastOwner(userId, null);
      // Reactivating GROWS the active-member set, so it is subject to the plan cap too —
      // else add-on-Pro → deactivate → downgrade → reactivate smuggles a collaborator onto
      // a Free tenant. The collaborator count is taken under the limits lock, only on a real
      // inactive→active transition, and excludes the revoked row — exactly as `addMember`.
      const affected = patch.active
        ? await this.memberships.reactivateMember(userId, (collaborators, manager) =>
            this.limits.assertBelow("collaborators.max", collaborators, manager),
          )
        : await this.memberships.setMemberActive(userId, false);
      if (affected === 0) throw new BadRequestException("Not a member of this tenant");
    }
  }

  /**
   * Revoke a membership. Deactivates rather than deletes, so the audit trail survives —
   * and the effect is immediate: resolution only ever considers active rows.
   */
  async removeMember(userId: string): Promise<void> {
    this.assertCanAdminister();
    await this.assertCanManageTarget(userId);
    await this.assertNotLastOwner(userId, null);
    const affected = await this.memberships.setMemberActive(userId, false);
    if (affected === 0) throw new BadRequestException("Not a member of this tenant");
  }

  /**
   * Member administration needs tenant-level ADMIN or better — read from the MEMBERSHIP
   * in the current frame, not from the access token. The platform operator passes too
   * (their frame carries no tenant role).
   */
  private assertCanAdminister(): void {
    this.ctx.requireTenantId();
    if (this.ctx.isPlatform()) return;
    if (!tenantRoleAtLeast(this.ctx.getTenantRole(), TenantRole.ADMIN)) {
      throw new ForbiddenException("Requires tenant ADMIN or OWNER.");
    }
  }

  /**
   * The role-hierarchy gate for handing OUT a role. An actor may grant only a role beneath
   * their own — so an ADMIN grants MEMBER and nothing else (an ADMIN cannot mint ADMINs or
   * OWNERs), while an OWNER, being the top rank, may grant any role including OWNER.
   *
   * Enforced HERE, not in the DTO: a static `@IsIn` cannot know the caller's tenant role.
   * The platform operator (whose frame carries no tenant role) is exempt — that surface is
   * already gated by the platform `@Roles(OWNER)` on its controller. Violations are a plain
   * 403: the caller knows their own rank, so there is nothing to hide.
   */
  private assertCanAssign(role: TenantRole): void {
    if (this.ctx.isPlatform()) return;
    const actor = this.ctx.getTenantRole();
    if (actor === TenantRole.OWNER) return;
    if (!tenantRoleOutranks(actor, role)) {
      throw new ForbiddenException(
        "You cannot assign a role at or above your own. An ADMIN may grant only the USER role.",
      );
    }
  }

  /**
   * The role-hierarchy gate for ACTING ON an existing member. Two rules:
   *
   *  - **No self-administration.** Nobody edits their own role or active flag through the
   *    member routes — that is how an ADMIN would self-promote or self-disable. Own profile
   *    (name/avatar/password) still lives on `/auth/me`. A 403: the caller obviously exists.
   *  - **Only downward.** An actor may act only on a member they strictly outrank (an OWNER,
   *    at the top, may also act on other OWNERs — last-owner protection still applies). An
   *    ADMIN therefore cannot touch another ADMIN or the OWNER. That is a **404**, not 403:
   *    the target is named by an id in the URL, and 403 would confirm the row exists.
   *
   * The platform operator is exempt (see `assertCanAssign`).
   */
  private async assertCanManageTarget(targetUserId: string): Promise<void> {
    if (this.ctx.isPlatform()) return;
    if (targetUserId === this.ctx.getUserId()) {
      throw new ForbiddenException("You cannot change your own role or status.");
    }
    const target = await this.memberships.findMember(targetUserId);
    if (!target) return; // not a member of this tenant — the mutation reports it downstream
    const actor = this.ctx.getTenantRole();
    const canManage = actor === TenantRole.OWNER || tenantRoleOutranks(actor, target.role);
    if (!canManage) {
      throw new NotFoundException("Not a member of this tenant");
    }
  }

  /** Refuse the change that would leave a tenant with nobody able to administer it. */
  private async assertNotLastOwner(
    userId: string,
    newRole: TenantRole | null,
  ): Promise<void> {
    if (newRole === TenantRole.OWNER) return;
    const target = await this.memberships.findMember(userId);
    if (!target || target.role !== TenantRole.OWNER || !target.active) return;
    const owners = await this.memberships.countActiveOwners(TenantRole.OWNER);
    if (owners <= 1) {
      throw new BadRequestException(
        "This is the tenant's last owner — promote another member first.",
      );
    }
  }
}

function toMemberSummary(
  m: { userId: string; role: TenantRole; active: boolean; createdAt: Date },
  email = "",
  name: string | null = null,
): MemberSummary {
  return {
    userId: m.userId,
    email,
    name,
    role: m.role,
    active: m.active,
    createdAt: m.createdAt,
  };
}
