import { ForbiddenException, Injectable, InternalServerErrorException, NotFoundException } from "@nestjs/common";
import { AsyncLocalStorage } from "node:async_hooks";
import type { TenantRole } from "engine/modules/tenancy/database/enums/tenant-role.enum.ts";

export interface TenantContext {
  tenantId: string | null;
  userId?: string;
  role?: string;
  tenantRole?: TenantRole;
  authority: TenantAuthority;
}

export enum TenantAuthority {
  MEMBERSHIP = "MEMBERSHIP",
  SUPPORT = "SUPPORT",
  PLATFORM = "PLATFORM",
}

@Injectable()
export class TenantContextService {
  private readonly als = new AsyncLocalStorage<TenantContext>();

  run<T>(ctx: TenantContext, fn: () => T): T {
    return this.als.run(ctx, fn);
  }

  runAs<T>(tenantId: string, userId: string | undefined, fn: () => T): T {
    return this.als.run(
      {
        tenantId,
        userId,
        authority: TenantAuthority.MEMBERSHIP,
      },
      fn,
    );
  }

  runAsPlatformFor<T>(tenantId: string, userId: string | undefined, fn: () => T): T {
    return this.als.run(
      {
        tenantId,
        userId,
        authority: TenantAuthority.PLATFORM,
      },
      fn,
    );
  }

  runAsSystem<T>(fn: () => T): T {
    return this.als.run(
      {
        tenantId: null,
        authority: TenantAuthority.PLATFORM,
      },
      fn,
    );
  }

  hasFrame(): boolean {
    return this.als.getStore() !== undefined;
  }

  getTenantId(): string | null {
    return this.als.getStore()?.tenantId ?? null;
  }

  getUserId(): string | undefined {
    return this.als.getStore()?.userId;
  }

  getTenantRole(): TenantRole | undefined {
    return this.als.getStore()?.tenantRole;
  }

  isPlatform(): boolean {
    return this.als.getStore()?.authority === TenantAuthority.PLATFORM;
  }

  isSupport(): boolean {
    return this.als.getStore()?.authority === TenantAuthority.SUPPORT;
  }

  requireTenantId(): string {
    const ctx = this.als.getStore();
    if (!ctx) throw noFrame();
    if (!ctx.tenantId) {
      throw new ForbiddenException(
        "No tenant selected for this request. Send X-Tenant-Id with a tenant you are " + "a member of.",
      );
    }
    return ctx.tenantId;
  }

  getTenantIdOrPlatform(): string | null {
    const ctx = this.als.getStore();
    if (!ctx) throw noFrame();
    if (ctx.tenantId) return ctx.tenantId;
    if (ctx.authority === TenantAuthority.PLATFORM) return null;
    throw new ForbiddenException("No tenant selected for this request.");
  }

  assertOwnershipOrPlatform(resourceTenantId: string): string {
    const scope = this.getTenantIdOrPlatform();
    if (scope === null) return resourceTenantId;
    if (scope !== resourceTenantId) throw new NotFoundException("Resource not found");
    return scope;
  }
}

function noFrame(): InternalServerErrorException {
  return new InternalServerErrorException(
    "No tenant context: this code is running outside a request. Wrap it in " +
      "TenantContextService.runAs(tenantId, userId, fn) or runAsSystem(fn).",
  );
}
