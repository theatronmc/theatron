import { Injectable } from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";

@Injectable()
export class Transactions {
  constructor(private readonly dataSource: DataSource) {}

  run<T>(manager: EntityManager | undefined, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return manager ? work(manager) : this.dataSource.transaction(work);
  }
}
