import { Injectable } from "@nestjs/common";
import { DataSource, In, Repository } from "typeorm";
import { Tool } from "engine/modules/core/database/entities/tool.entity.ts";

/**
 * The platform capability catalog. Deliberately a PLAIN repository, not a scoped one:
 * `tools` has no `tenant_id` and nothing private in it — every tenant sees the same list,
 * which is exactly what the plugin build supports. Writes come from the plugin sync only.
 */
@Injectable()
export class ToolRepository extends Repository<Tool> {
  constructor(dataSource: DataSource) {
    super(Tool, dataSource.createEntityManager());
  }

  findByKeys(toolKeys: string[]): Promise<Tool[]> {
    if (toolKeys.length === 0) return Promise.resolve([]);
    return this.find({ where: { toolKey: In(toolKeys) } });
  }

  findByIds(ids: string[]): Promise<Tool[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.find({ where: { id: In(ids) } });
  }

  findAllOrdered(): Promise<Tool[]> {
    return this.find({ order: { toolKey: "ASC" } });
  }
}
