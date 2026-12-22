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

  async create(dto: CreateTenantDto, callerUserId: string): Promise<Tenant> {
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
        name: fullName || dto.accountEmail,
      });
      ownerId = account.id;
    }

    const tenant = await this.tenants.createWithOwner(
      { name: dto.name, slug, ...(dto.timeZone ? { timeZone: dto.timeZone } : {}) },
      ownerId,
    );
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

  nameOf(id: string): Promise<string | null> {
    return this.tenants.nameOf(id);
  }

  findActive(id: string): Promise<Tenant | null> {
    return this.tenants.findActiveById(id);
  }

  async update(id: string, dto: UpdateTenantDto): Promise<Tenant> {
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

  async current(): Promise<Tenant> {
    const id = this.ctx.requireTenantId();
    const tenant = await this.tenants.findActiveById(id);
    if (!tenant) throw new NotFoundException("Tenant not found");
    return tenant;
  }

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
