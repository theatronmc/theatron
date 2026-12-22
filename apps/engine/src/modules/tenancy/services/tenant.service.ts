import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { TENANT_CREATED, type TenantCreatedEvent } from "engine/modules/tenancy/tenancy.events.ts";
import { TenantRepository } from "engine/modules/tenancy/database/repositories/tenant.repository.ts";
import type { Tenant } from "engine/modules/tenancy/database/entities/tenant.entity.ts";
import { TenantContextService } from "engine/modules/tenancy/context/tenant-context.service.ts";
import { UserProvisioningService } from "engine/modules/identity";
import type { CreateTenantDto } from "engine/modules/tenancy/dtos/create-tenant.dto.ts";
import type { UpdateTenantDto } from "engine/modules/tenancy/dtos/update-tenant.dto.ts";
import type { UpdateWorkspaceDto } from "engine/modules/tenancy/dtos/update-workspace.dto.ts";
import { trimEdgeHyphens } from "engine/shared/string-edges.ts";

@Injectable()
export class TenantService {
  private readonly logger = new Logger(TenantService.name);

  constructor(
    private readonly tenants: TenantRepository,
    private readonly ctx: TenantContextService,
    private readonly provisioning: UserProvisioningService,
    private readonly events: EventEmitter2,
  ) {}

  /**
   * Create a tenant and make `ownerUserId` its first OWNER — a tenant nobody is a member
   * of cannot be reached at all, since request scope now comes from memberships.
   *
   * The slug pre-check gives the common case a clean 409; the race is caught by the
   * unique index inside `createWithOwner`.
   */
  /**
   * Provision a tenant and, when the account fields are supplied, its first administrator
   * in the same call: the account is created already verified and its generated password
   * is mailed to it. That is the product's original flow — an operator sets up a school
   * and the person who will run it, in one step.
   *
   * The slug is checked BEFORE the account is created. The other order leaves an orphaned
   * account behind whenever the slug is taken, and the address is then burnt: a retry
   * fails on "email already exists" instead of the real problem.
   */
  async create(dto: CreateTenantDto, callerUserId: string): Promise<Tenant> {
    // An explicit slug is still honoured, and still conflicts loudly: a caller that named
    // one meant that one. A derived slug is made unique instead — the name is the thing
    // the user chose, and two schools may legitimately share it.
    let slug: string;
    if (dto.slug) {
      if (await this.tenants.findBySlug(dto.slug)) {
        throw new ConflictException("Tenant slug already taken");
      }
      slug = dto.slug;
    } else {
      slug = await this.deriveUniqueSlug(dto.name);
    }

    let ownerId = dto.ownerUserId ?? callerUserId;

    if (dto.accountEmail) {
      const fullName = [dto.accountName, dto.accountSurname].filter(Boolean).join(" ").trim();
      const account = await this.provisioning.provisionWithGeneratedPassword({
        email: dto.accountEmail,
        // Identity's User carries one `name`; the form still asks for both because that is
        // what an administrator expects to type.
        name: fullName || dto.accountEmail,
      });
      ownerId = account.id;
    }

    // `timeZone` is spread in only when given: an explicit `timeZone: undefined` key would
    // still be a defined property on the object TypeORM inserts from, which risks writing a
    // literal NULL instead of leaving the column out of the INSERT so the DB default applies.
    const tenant = await this.tenants.createWithOwner(
      { name: dto.name, slug, ...(dto.timeZone ? { timeZone: dto.timeZone } : {}) },
      ownerId,
    );
    // Awaited so a referral is attributed before the caller sees the tenant; never fatal — a bad
    // code or a failing listener must not fail a creation that already committed (ADR-0144 §6).
    try {
      await this.events.emitAsync(TENANT_CREATED, {
        tenantId: tenant.id,
        ownerUserId: ownerId,
        referralCode: dto.referralCode ?? null,
      } satisfies TenantCreatedEvent);
    } catch (error) {
      this.logger.error(`A tenant.created listener failed for tenant ${tenant.id}: ${(error as Error).message}`);
    }
    return tenant;
  }

  /**
   * `Scuola Giovanni Pascoli` → `scuola-giovanni-pascoli`, then `-2`, `-3`… until free.
   *
   * The loop is bounded and the check is not atomic: two simultaneous creates can both
   * see the same slug free. The unique index on `tenants.slug` is what actually enforces
   * it — this only keeps the common case out of the error path.
   */
  private async deriveUniqueSlug(name: string): Promise<string> {
    const base =
      trimEdgeHyphens(
        name
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9]+/g, "-"),
      ).slice(0, 60) || "tenant";

    if (!(await this.tenants.findBySlug(base))) return base;
    for (let n = 2; n < 100; n++) {
      const candidate = `${base}-${n}`;
      if (!(await this.tenants.findBySlug(candidate))) return candidate;
    }
    throw new ConflictException("Could not derive a free slug for that name");
  }

  /** The workspace's display name, or `null` when there is no such workspace. */
  nameOf(id: string): Promise<string | null> {
    return this.tenants.nameOf(id);
  }

  /** An active workspace by id, `null` when it is missing or suspended. */
  findActive(id: string): Promise<Tenant | null> {
    return this.tenants.findActiveById(id);
  }

  /**
   * Rename a tenant, re-slug it, or flip its `active` flag. One route for all three: the
   * servers surface already treats "attiva / disattiva" as `PATCH { active }`, and a
   * dedicated toggle route would be a second convention for the same write.
   *
   * The slug is pre-checked for a clean 409, exactly as `create` does; the unique index is
   * still what enforces it (see `TenantRepository.patch`).
   */
  async update(id: string, dto: UpdateTenantDto): Promise<Tenant> {
    // Not `findActiveById`: a suspended tenant is precisely the one an operator needs to
    // reach, to restore it.
    const tenant = await this.tenants.findById(id);
    if (!tenant) throw new NotFoundException("Tenant not found");

    if (dto.slug && dto.slug !== tenant.slug) {
      if (await this.tenants.findBySlug(dto.slug)) {
        throw new ConflictException("Tenant slug already taken");
      }
    }

    const patch: Partial<Tenant> = {};
    if (dto.name !== undefined) patch.name = dto.name;
    if (dto.slug !== undefined) patch.slug = dto.slug;
    if (dto.active !== undefined) patch.active = dto.active;
    if (Object.keys(patch).length === 0) return tenant;

    const result = await this.tenants.patch(id, patch);
    if (!result) throw new NotFoundException("Tenant not found");
    return result;
  }

  /**
   * The tenant of the CURRENT request frame. Reads the tenant id from the context, never
   * from a path or query parameter — there is nothing here for a caller to tamper with.
   */
  async current(): Promise<Tenant> {
    const id = this.ctx.requireTenantId();
    const tenant = await this.tenants.findActiveById(id);
    if (!tenant) throw new NotFoundException("Tenant not found");
    return tenant;
  }

  /**
   * Rename the CURRENT tenant or flip its Server File Changes switch — the tenant-admin
   * self-service path (the controller gates it to tenant ADMIN or better). The id comes from the
   * frame, never a parameter, so there is nothing to authorize against; renaming reuses `update`,
   * which is where the slug conflict and existence checks already live.
   *
   * The switch lets Quentin change files on the tenant's servers, so Tenant Support Mode may not
   * flip it (ADR-0130); a support rename stays ordinary CRUD (ADR-0076).
   */
  async updateCurrent(dto: UpdateWorkspaceDto): Promise<Tenant> {
    const id = this.ctx.requireTenantId();
    const { name, serverFileChangesEnabled } = dto;
    if (name === undefined && serverFileChangesEnabled === undefined) {
      throw new BadRequestException("name or serverFileChangesEnabled is required");
    }
    if (serverFileChangesEnabled !== undefined && this.ctx.isSupport()) {
      throw new ForbiddenException("This action is unavailable in Tenant Support Mode.");
    }
    const renamed = await this.update(id, { name });
    if (serverFileChangesEnabled === undefined) return renamed;
    const tenant = await this.tenants.patch(id, { serverFileChangesEnabled });
    if (!tenant) throw new NotFoundException("Tenant not found");
    return tenant;
  }
}
