import {
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from "@nestjs/common";
import { AsyncLocalStorage } from "node:async_hooks";
import type { TenantRole } from "../database/enums/tenant-role.enum.ts";

/**
 * The resolved scope of the current unit of work. Built ONCE per request by
 * `TenantMiddleware` from the authenticated principal's memberships (never from a raw
 * client header — see ADR-0007), or explicitly by `runAs` / `runAsSystem` for work that
 * has no request behind it.
 */
export interface TenantContext {
  /** The tenant every scoped read/write is confined to. `null` = no tenant selected. */
  tenantId: string | null;
  /** The user the work is attributed to, when there is one. */
  userId?: string;
  /** The PLATFORM role from the access token (Identity's Role). */
  role?: string;
  /** The caller's effective role INSIDE `tenantId`. Support resolves as tenant OWNER. */
  tenantRole?: TenantRole;
  /** The authority that opened this tenant frame. */
  authority: TenantAuthority;
}

export enum TenantAuthority {
  MEMBERSHIP = "MEMBERSHIP",
  SUPPORT = "SUPPORT",
  PLATFORM = "PLATFORM",
}

/**
 * Request-scoped tenant context via AsyncLocalStorage, and the single place isolation is
 * decided. `TenantScopedRepository` reads the scope from here, so a scoped repository
 * cannot run an unscoped query by forgetting a `where`.
 *
 * ## Why there is no `get()`
 *
 * The old public `get()` returned `TenantContext | undefined`, which made
 * `find({ where: { tenantId: ctx.get()?.tenantId } })` the natural idiom. In a cron, an
 * `@OnEvent` listener or an MCP tool there is no ALS frame, so that property is
 * `undefined`, TypeORM DROPS it from the WHERE clause, and the query quietly returns
 * every tenant's rows. The accessors below either return an explicit `null` (which
 * repositories treat as "platform-wide", and only a platform frame can produce) or
 * throw. Background code must declare its scope with `runAs` / `runAsSystem`.
 */
@Injectable()
export class TenantContextService {
  private readonly als = new AsyncLocalStorage<TenantContext>();

  /**
   * Open a frame. Reserved for `TenantMiddleware` — application code wants `runAs` or
   * `runAsSystem`, which cannot accidentally forge a platform frame.
   */
  run<T>(ctx: TenantContext, fn: () => T): T {
    return this.als.run(ctx, fn);
  }

  /**
   * Run `fn` scoped to one tenant. The entry point for work with no request behind it —
   * a cron sweeping tenants, a queue consumer, a webhook that resolved its tenant from
   * the provider payload, an MCP tool that resolved it from the calling principal.
   *
   * Callers are responsible for the authorization that produced `tenantId`: this opens
   * the frame, it does not check a membership.
   */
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

  /**
   * Run `fn` scoped to one tenant, WITH platform authority — a deployment operator acting
   * on a named tenant.
   *
   * `tenantId` is set, so `getTenantIdOrPlatform()` returns it and every scoped repository
   * filters to that tenant exactly as on an ordinary request: platform authority here does
   * NOT widen the query, it only satisfies the tenant-role checks that an operator has no
   * membership to satisfy. Authorization for the id itself is the caller's job — the route
   * that uses this is `@Roles(Role.OWNER)`.
   */
  runAsPlatformFor<T>(
    tenantId: string,
    userId: string | undefined,
    fn: () => T,
  ): T {
    return this.als.run(
      {
        tenantId,
        userId,
        authority: TenantAuthority.PLATFORM,
      },
      fn,
    );
  }

  /**
   * Run `fn` with NO tenant and platform authority — scoped repositories skip the tenant
   * filter entirely. For genuinely cross-tenant maintenance (backfills, a cron that
   * enumerates tenants before calling `runAs` for each). Not reachable from a request:
   * only the middleware's platform-role path opens an equivalent frame.
   */
  runAsSystem<T>(fn: () => T): T {
    return this.als.run(
      {
        tenantId: null,
        authority: TenantAuthority.PLATFORM,
      },
      fn,
    );
  }

  /** Whether any frame is open at all. */
  hasFrame(): boolean {
    return this.als.getStore() !== undefined;
  }

  /**
   * The current tenant, or `null` when none is selected (anonymous request, a user with
   * no single obvious tenant, or a platform frame). For guards, logging and branching —
   * NOT for building a WHERE clause: use `requireTenantId` or a scoped repository.
   */
  getTenantId(): string | null {
    return this.als.getStore()?.tenantId ?? null;
  }

  getUserId(): string | undefined {
    return this.als.getStore()?.userId;
  }

  /** The caller's role inside the current tenant, when it came from a membership row. */
  getTenantRole(): TenantRole | undefined {
    return this.als.getStore()?.tenantRole;
  }

  /** True for a platform operator or `runAsSystem`. */
  isPlatform(): boolean {
    return this.als.getStore()?.authority === TenantAuthority.PLATFORM;
  }

  /** True only for a browser-selected Tenant Support Mode request. */
  isSupport(): boolean {
    return this.als.getStore()?.authority === TenantAuthority.SUPPORT;
  }

  /**
   * The tenant for the current unit of work. Throws rather than returning a falsy value
   * that a caller might interpolate into a query.
   *
   * - No frame at all → 500: the code path runs outside a request and forgot `runAs`.
   *   That is a wiring bug in YOUR code, and it must be loud.
   * - Frame, but no tenant → 403: the caller is authenticated but has not selected (or
   *   may not select) a tenant. It used to be a bare `Error`, i.e. a 500 with a stack.
   */
  requireTenantId(): string {
    const ctx = this.als.getStore();
    if (!ctx) throw noFrame();
    if (!ctx.tenantId) {
      throw new ForbiddenException(
        "No tenant selected for this request. Send X-Tenant-Id with a tenant you are " +
          "a member of.",
      );
    }
    return ctx.tenantId;
  }

  /**
   * The scope for a tenant-filtered query:
   *  - a tenant id → filter by it;
   *  - `null` → PLATFORM-WIDE (no filter). Only a platform frame yields this.
   * Throws for any non-platform caller without a tenant, so "no filter" can never be
   * reached by accident.
   */
  getTenantIdOrPlatform(): string | null {
    const ctx = this.als.getStore();
    if (!ctx) throw noFrame();
    if (ctx.tenantId) return ctx.tenantId;
    if (ctx.authority === TenantAuthority.PLATFORM) return null;
    throw new ForbiddenException("No tenant selected for this request.");
  }

  /**
   * The IDOR primitive. Call it with the tenant id of a resource you loaded by its own
   * id, before returning or mutating it.
   *
   * A mismatch throws NOT FOUND, not forbidden — deliberately. "403 Forbidden" confirms
   * the row exists, which is itself a cross-tenant read: an attacker can enumerate ids
   * and learn which ones are real. Platform frames pass through and adopt the resource's
   * tenant.
   */
  assertOwnershipOrPlatform(resourceTenantId: string): string {
    const scope = this.getTenantIdOrPlatform();
    if (scope === null) return resourceTenantId;
    if (scope !== resourceTenantId)
      throw new NotFoundException("Resource not found");
    return scope;
  }
}

function noFrame(): InternalServerErrorException {
  return new InternalServerErrorException(
    "No tenant context: this code is running outside a request. Wrap it in " +
      "TenantContextService.runAs(tenantId, userId, fn) or runAsSystem(fn).",
  );
}
