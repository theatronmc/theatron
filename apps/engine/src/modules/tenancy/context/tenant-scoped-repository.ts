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

export interface TenantScoped extends ObjectLiteral {
  tenantId: string;
}

type TenantWhere<T extends ObjectLiteral> = FindOptionsWhere<T> | FindOptionsWhere<T>[];

type PatchOf<T extends ObjectLiteral> = Parameters<Repository<T>["update"]>[1];

export abstract class TenantScopedRepository<T extends TenantScoped> {
  protected constructor(
    private readonly repo: Repository<T>,
    protected readonly tenantCtx: TenantContextService,
  ) {}

  protected unscoped(): Repository<T> {
    return this.repo;
  }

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

  async update(where: FindOptionsWhere<T>, patch: PatchOf<T>): Promise<number> {
    const res = await this.repo.update(this.scopeWhere(where) as FindOptionsWhere<T>, patch);
    return res.affected ?? 0;
  }

  async delete(where: FindOptionsWhere<T>): Promise<number> {
    const res = await this.repo.delete(this.scopeWhere(where) as FindOptionsWhere<T>);
    return res.affected ?? 0;
  }

  async softDelete(where: FindOptionsWhere<T>): Promise<number> {
    const res = await this.repo.softDelete(this.scopeWhere(where) as FindOptionsWhere<T>);
    return res.affected ?? 0;
  }

  protected scopedQueryBuilder(alias: string): SelectQueryBuilder<T> {
    const qb = this.repo.createQueryBuilder(alias);
    const scope = this.tenantCtx.getTenantIdOrPlatform();
    if (scope !== null) {
      qb.andWhere(`${alias}.tenantId = :__tenantId`, { __tenantId: scope });
    }
    return qb;
  }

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
        scoped = Array.isArray(where) ? where.map((w) => ({ ...w, ...tenant })) : { ...where, ...tenant };
      }
    }
    return scoped;
  }
}
