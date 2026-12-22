import { InternalServerErrorException, NotFoundException } from "@nestjs/common";
import type {
  DeepPartial,
  FindManyOptions,
  FindOneOptions,
  FindOptionsWhere,
  ObjectLiteral,
  Repository,
  SelectQueryBuilder,
} from "typeorm";
import type { TenantContextService } from "engine/modules/tenancy/context/tenant-context.service.ts";

/** Any entity carrying the isolation column. */
export interface TenantScoped extends ObjectLiteral {
  tenantId: string;
}

type TenantWhere<T extends ObjectLiteral> = FindOptionsWhere<T> | FindOptionsWhere<T>[];

/** `Repository<T>["update"]`'s patch type, without the deep `typeorm/...` import path. */
type PatchOf<T extends ObjectLiteral> = Parameters<Repository<T>["update"]>[1];

/**
 * THE ENFORCEMENT SEAM (ADR-0007 §3).
 *
 * Tenant isolation used to be a documentation claim: the module docstring said
 * "repositories read the current tenant from here and filter by it", but no repository
 * ever read the context. Every tenant predicate was hand-written from a caller-supplied
 * argument, so isolation held only as long as nobody forgot a `where` — and a forgotten
 * `where` fails SILENTLY, returning other tenants' rows with a 200.
 *
 * A repository that extends this class cannot make that mistake. It does not extend
 * `Repository<T>`: the underlying TypeORM repository is PRIVATE, so there is no inherited
 * `find()` that skips the filter. Every read below merges `tenantId` into the WHERE, every
 * write stamps it, and the scope comes from `TenantContextService`, never from an argument.
 *
 * Scope semantics, from `getTenantIdOrPlatform()`:
 *  - a tenant id → filtered;
 *  - `null` → PLATFORM-WIDE, no filter. Only a platform operator's frame (or
 *    `runAsSystem`) produces this;
 *  - no frame / no tenant → throws. "Unscoped by accident" is not reachable.
 *
 * ESCAPE HATCH: `unscoped()` returns the raw repository, for the few reads that must run
 * BEFORE a tenant frame exists (membership resolution) or genuinely span tenants. Name
 * such methods `…AcrossTenants()` so they are visible in review — and prefer wrapping the
 * work in `runAs()` / `runAsSystem()` where you can.
 *
 * NOT COVERED: raw SQL (`manager.query`), `unscoped()`, and query builders you construct
 * yourself. Use `scopedQueryBuilder()` for the last one. There is no Postgres RLS behind
 * this (ADR-0007 §5) — the guarantee is application-layer.
 */
export abstract class TenantScopedRepository<T extends TenantScoped> {
  protected constructor(
    private readonly repo: Repository<T>,
    protected readonly tenantCtx: TenantContextService,
  ) {}

  /** The raw repository. Deliberately protected and deliberately ugly to reach for. */
  protected unscoped(): Repository<T> {
    return this.repo;
  }

  /** A new (unsaved) entity instance — no DB access, so nothing to scope. */
  protected createEntity(data: DeepPartial<T>): T {
    return this.repo.create(data);
  }

  find(options: FindManyOptions<T> = {}): Promise<T[]> {
    return this.repo.find({ ...options, where: this.scopeWhere(options.where) });
  }

  findOne(options: FindOneOptions<T>): Promise<T | null> {
    return this.repo.findOne({ ...options, where: this.scopeWhere(options.where) });
  }

  findBy(where: TenantWhere<T>): Promise<T[]> {
    return this.repo.find({ where: this.scopeWhere(where) });
  }

  findOneBy(where: TenantWhere<T>): Promise<T | null> {
    return this.repo.findOne({ where: this.scopeWhere(where) });
  }

  count(options: FindManyOptions<T> = {}): Promise<number> {
    return this.repo.count({ ...options, where: this.scopeWhere(options.where) });
  }

  exists(options: FindManyOptions<T> = {}): Promise<boolean> {
    return this.repo.exists({ ...options, where: this.scopeWhere(options.where) });
  }

  /**
   * Insert or update, with `tenantId` forced to the current scope.
   *
   * When the entity carries an `id` (i.e. this is an update) the row is first re-read
   * THROUGH the scope: without that check, `save({ id: <other tenant's row> })` would
   * both overwrite it and rewrite its `tenantId` to ours. A miss is a 404, not a 403 —
   * same reasoning as `assertOwnershipOrPlatform`.
   */
  async save(entity: DeepPartial<T>): Promise<T> {
    const scope = this.tenantCtx.getTenantIdOrPlatform();
    const explicit = (entity as { tenantId?: string }).tenantId;
    const tenantId = scope ?? explicit;
    if (!tenantId) {
      throw new InternalServerErrorException(
        "Tenant-scoped write from a platform frame must name its tenantId explicitly.",
      );
    }
    const id = (entity as { id?: unknown }).id;
    if (id !== undefined && id !== null) {
      const existing = await this.findOneBy({ id } as unknown as FindOptionsWhere<T>);
      if (!existing) throw new NotFoundException("Resource not found");
    }
    return this.repo.save({ ...entity, tenantId } as DeepPartial<T>);
  }

  /**
   * Insert one new row, with `tenantId` forced to the current scope like `save`. For a row whose
   * id the caller chose: `save` would take that id for an update and 404 on the missing row.
   */
  async insert(entity: DeepPartial<T>): Promise<T> {
    const scope = this.tenantCtx.getTenantIdOrPlatform();
    const tenantId = scope ?? (entity as { tenantId?: string }).tenantId;
    if (!tenantId) {
      throw new InternalServerErrorException(
        "Tenant-scoped write from a platform frame must name its tenantId explicitly.",
      );
    }
    const row = this.repo.create({ ...entity, tenantId } as DeepPartial<T>);
    await this.repo.insert(row);
    return row;
  }

  /** Narrow, named update. The criteria are ANDed with the tenant scope. */
  async update(where: FindOptionsWhere<T>, patch: PatchOf<T>): Promise<number> {
    const res = await this.repo.update(this.scopeWhere(where) as FindOptionsWhere<T>, patch);
    return res.affected ?? 0;
  }

  async delete(where: FindOptionsWhere<T>): Promise<number> {
    const res = await this.repo.delete(this.scopeWhere(where) as FindOptionsWhere<T>);
    return res.affected ?? 0;
  }

  /**
   * Soft delete — stamps the entity's `@DeleteDateColumn` instead of destroying the row.
   * The criteria are ANDed with the tenant scope exactly like `delete`, so this stays
   * inside the seam (unlike TypeORM's `softRemove`, which loads a detached entity and
   * would bypass it). Only meaningful on entities that declare a `@DeleteDateColumn`;
   * on others TypeORM throws, which is the correct failure.
   */
  async softDelete(where: FindOptionsWhere<T>): Promise<number> {
    const res = await this.repo.softDelete(this.scopeWhere(where) as FindOptionsWhere<T>);
    return res.affected ?? 0;
  }

  /**
   * A query builder with the tenant predicate already applied. Use this instead of
   * `unscoped().createQueryBuilder()` — a hand-rolled builder is outside the seam.
   */
  protected scopedQueryBuilder(alias: string): SelectQueryBuilder<T> {
    const qb = this.repo.createQueryBuilder(alias);
    const scope = this.tenantCtx.getTenantIdOrPlatform();
    if (scope !== null) {
      qb.andWhere(`${alias}.tenantId = :__tenantId`, { __tenantId: scope });
    }
    return qb;
  }

  /** IDOR check for a row you loaded outside the seam. Throws 404 on mismatch. */
  protected assertOwnership(resourceTenantId: string): string {
    return this.tenantCtx.assertOwnershipOrPlatform(resourceTenantId);
  }

  private scopeWhere(where?: TenantWhere<T>): TenantWhere<T> | undefined {
    const scope = this.tenantCtx.getTenantIdOrPlatform();
    let scoped: TenantWhere<T> | undefined = where;
    if (scope !== null) {
      const tenant = { tenantId: scope } as FindOptionsWhere<T>;
      if (!where) {
        scoped = tenant;
      } else {
        // An array of WHEREs is an OR: the tenant predicate must be merged into EVERY branch,
        // or one branch silently spans tenants.
        scoped = Array.isArray(where) ? where.map((w) => ({ ...w, ...tenant })) : { ...where, ...tenant };
      }
    }
    return scoped;
  }
}
