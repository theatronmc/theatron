import type { MigrationInterface, QueryRunner } from "typeorm";
import { functions } from "./functions.ts";
import { authoring } from "./authoring.ts";
import { authoringIndexes } from "./authoringIndexes.ts";
import { core } from "./core.ts";
import { extension } from "./extension.ts";
import { gateway } from "./gateway.ts";
import { intent } from "./intent.ts";
import { permissions } from "./permissions.ts";
import { identity } from "./identity.ts";
import { tenancy } from "./tenancy.ts";
import { references } from "./references.ts";
import { CommunityReporting1797100000000 } from "./reporting.ts";
import { CommunityStoreLinks1797200000000 } from "./store-links.ts";
import { CommunityStoreInstalls1797300000000 } from "./store-installs.ts";
import { CommunityStoreRefunds1797400000000 } from "./store-refunds.ts";
import { tools } from "./tools.ts";

export class CommunityBaseline1797000000000 implements MigrationInterface {
  readonly name = "CommunityBaseline1797000000000";

  async up(runner: QueryRunner): Promise<void> {
    for (const sql of [
      functions,
      authoring,
      authoringIndexes,
      core,
      extension,
      gateway,
      intent,
      permissions,
      identity,
      tenancy,
      references,
      tools,
    ])
      await runner.query(sql);
  }

  async down(): Promise<never> {
    throw new Error("Restore the Community database from a backup to roll back the baseline.");
  }
}

export const communityMigrations = [
  CommunityBaseline1797000000000,
  CommunityReporting1797100000000,
  CommunityStoreLinks1797200000000,
  CommunityStoreInstalls1797300000000,
  CommunityStoreRefunds1797400000000,
];
