import type { EntityManager } from "typeorm";

export abstract class PendingMember {
  abstract create(input: { email: string; name: string }, manager: EntityManager): Promise<string>;
}
