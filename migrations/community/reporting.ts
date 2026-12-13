import type { MigrationInterface, QueryRunner } from "typeorm";

export class CommunityReporting1797100000000 implements MigrationInterface {
  readonly name = "CommunityReporting1797100000000";

  async up(runner: QueryRunner) {
    await runner.query(`
      CREATE TABLE public.community_reporting (
        singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
        enabled_since timestamptz,
        last_window timestamptz
      );
      INSERT INTO public.community_reporting (enabled_since) VALUES (now());
    `);
  }

  async down(): Promise<never> {
    throw new Error("Restore the pre-upgrade Community backup to roll back reporting.");
  }
}
