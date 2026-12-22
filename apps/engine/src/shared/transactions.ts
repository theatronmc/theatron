import { Injectable } from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";

/** Opens a transaction for a service that may not hold a `DataSource` itself. */
@Injectable()
export class Transactions {
  constructor(private readonly dataSource: DataSource) {}

  /** Runs `work` on the caller's `manager`, or in a transaction of its own when the caller has none. */
  run<T>(manager: EntityManager | undefined, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return manager ? work(manager) : this.dataSource.transaction(work);
  }
}
