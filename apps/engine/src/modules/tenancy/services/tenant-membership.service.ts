import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { TenantMembershipRepository } from "engine/modules/tenancy/database/repositories/tenant-membership.repository.ts";
import { TenantContextService } from "engine/modules/tenancy/context/tenant-context.service.ts";
import {
  TenantRole,
  tenantRoleAtLeast,
  tenantRoleOutranks,
} from "engine/modules/tenancy/database/enums/tenant-role.enum.ts";
import { UserProvisioningService } from "engine/modules/identity";
import type { EntityManager } from "typeorm";
import { PendingMember } from "engine/modules/tenancy/ports/pending-member.ts";
import { USAGE_POLICY, type UsagePolicy } from "engine/modules/tenancy/limits/tenant-limits.port.ts";
import type { MemberPage, MemberSummary, TenantPage } from "engine/modules/tenancy/tenancy.types.ts";

export interface ResolvedTenant {
  tenantId: string | null;
  role?: TenantRole;
}

@Injectable()
export class TenantMembershipService {
  constructor(
    private readonly memberships: TenantMembershipRepository,
    private readonly ctx: TenantContextService,
    private readonly provisioning: UserProvisioningService,
    @Inject(USAGE_POLICY) private readonly limits: UsagePolicy,
    @Optional() private readonly pending?: PendingMember,
  ) {}

  async resolveForRequest(userId: string, requestedTenantId: string | null): Promise<ResolvedTenant> {
    const memberships = await this.memberships.findActiveForUserAcrossTenants(userId);
    if (requestedTenantId) {
      const match = memberships.find((m) => m.tenantId === requestedTenantId);
      if (!match) {
        throw new ForbiddenException("You are not a member of the requested tenant.");
      }
      return { tenantId: match.tenantId, role: match.role };
    }
    const [only] = memberships;
    if (memberships.length === 1 && only) {
      return { tenantId: only.tenantId, role: only.role };
    }
    return { tenantId: null };
  }

  async listForUser(userId: string, limit: number, offset: number, search?: string): Promise<TenantPage> {
    const [rows, total] = await this.memberships.findActiveForUserPageAcrossTenants(userId, limit, offset, search);
    return {
      items: rows.map((m) => ({
        id: m.tenantId,
        name: m.tenant.name,
        slug: m.tenant.slug,
        callerRole: m.role,
        active: m.tenant.active,
        createdAt: m.tenant.createdAt,
      })),
      total,
      limit,
      offset,
    };
  }

  async listMembers(limit: number, offset: number, search?: string): Promise<MemberPage> {
    this.ctx.requireTenantId();
    const { rows, total } = await this.memberships.listMembersWithIdentity(limit, offset, search);
    return {
      items: rows.map(({ membership, email, name }) => toMemberSummary(membership, email, name)),
      total,
      limit,
      offset,
    };
  }

  async addMember(input: {
    userId?: string;
    email?: string;
    name?: string;
    role?: TenantRole;
  }): Promise<MemberSummary> {
    this.assertCanAdminister();
    await this.limits.assertBelow("collaborators.max", await this.memberships.countActiveCollaborators());
    const role = input.role ?? TenantRole.MEMBER;

    if (input.userId && input.email) {
      throw new BadRequestException("Name an existing user by `userId`, or provision one with `email` — not both.");
    }

    this.assertCanAssign(role);

    const account = input.userId ?? (await this.newMember(input.email, input.name));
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

  async updateMember(userId: string, patch: { role?: TenantRole; active?: boolean }): Promise<void> {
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
      if (!patch.active) await this.assertNotLastOwner(userId, null);
      const affected = patch.active
        ? await this.memberships.reactivateMember(userId, (collaborators, manager) =>
            this.limits.assertBelow("collaborators.max", collaborators, manager),
          )
        : await this.memberships.setMemberActive(userId, false);
      if (affected === 0) throw new BadRequestException("Not a member of this tenant");
    }
  }

  async removeMember(userId: string): Promise<void> {
    this.assertCanAdminister();
    await this.assertCanManageTarget(userId);
    await this.assertNotLastOwner(userId, null);
    const affected = await this.memberships.setMemberActive(userId, false);
    if (affected === 0) throw new BadRequestException("Not a member of this tenant");
  }

  private assertCanAdminister(): void {
    this.ctx.requireTenantId();
    if (this.ctx.isPlatform()) return;
    if (!tenantRoleAtLeast(this.ctx.getTenantRole(), TenantRole.ADMIN)) {
      throw new ForbiddenException("Requires tenant ADMIN or OWNER.");
    }
  }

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

  private async assertCanManageTarget(targetUserId: string): Promise<void> {
    if (this.ctx.isPlatform()) return;
    if (targetUserId === this.ctx.getUserId()) {
      throw new ForbiddenException("You cannot change your own role or status.");
    }
    const target = await this.memberships.findMember(targetUserId);
    if (!target) return;
    const actor = this.ctx.getTenantRole();
    const canManage = actor === TenantRole.OWNER || tenantRoleOutranks(actor, target.role);
    if (!canManage) {
      throw new NotFoundException("Not a member of this tenant");
    }
  }

  private async assertNotLastOwner(userId: string, newRole: TenantRole | null): Promise<void> {
    if (newRole === TenantRole.OWNER) return;
    const target = await this.memberships.findMember(userId);
    if (!target || target.role !== TenantRole.OWNER || !target.active) return;
    const owners = await this.memberships.countActiveOwners(TenantRole.OWNER);
    if (owners <= 1) {
      throw new BadRequestException("This is the tenant's last owner — promote another member first.");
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
