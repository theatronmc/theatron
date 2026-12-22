import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import type { BedrockObservationCounts } from "@apeyron-engineering/shared-types";

export type { BedrockObservationCounts };

@Injectable()
export class BedrockSetObservationRepository {
  constructor(private readonly dataSource: DataSource) {}

  async record(input: { serverId: string; setId: string; outcome: "healthy" | "failed" }): Promise<boolean> {
    const rows = await this.dataSource.query<unknown[]>(
      `WITH target AS (SELECT "id", "lane", "seq" FROM "bedrock_provider_sets" WHERE "id" = $2),
            previous AS (
              SELECT COALESCE((
                SELECT o."outcome" = 'healthy' FROM "bedrock_set_observations" o
                  JOIN "bedrock_provider_sets" s ON s."id" = o."set_id"
                  JOIN target t ON s."lane" = t."lane" AND s."seq" < t."seq"
                 WHERE o."server_id" = $1
                 ORDER BY s."seq" DESC LIMIT 1
              ), false) AS healthy
            )
       INSERT INTO "bedrock_set_observations" ("server_id", "set_id", "outcome", "healthy_on_previous", "reported_at")
       SELECT $1, t."id", $3, p.healthy, now() FROM target t, previous p
       ON CONFLICT ("server_id", "set_id") DO UPDATE
         SET "outcome" = EXCLUDED."outcome", "healthy_on_previous" = EXCLUDED."healthy_on_previous",
             "reported_at" = EXCLUDED."reported_at"
         WHERE "bedrock_set_observations"."outcome" IS DISTINCT FROM EXCLUDED."outcome"
       RETURNING "id"`,
      [input.serverId, input.setId, input.outcome],
    );
    return rows.length > 0;
  }

  async countsFor(setIds: string[]): Promise<Map<string, BedrockObservationCounts>> {
    if (setIds.length === 0) return new Map();
    const rows = await this.dataSource.query<Array<BedrockObservationCounts & { set_id: string }>>(
      `SELECT "set_id",
              COUNT(*)::int AS "reported",
              COUNT(*) FILTER (WHERE "outcome" = 'healthy')::int AS "healthy",
              COUNT(*) FILTER (WHERE "outcome" = 'failed')::int AS "failed",
              COUNT(*) FILTER (WHERE "outcome" = 'failed' AND "healthy_on_previous")::int AS "failedAfterHealthy"
         FROM "bedrock_set_observations" WHERE "set_id" = ANY($1::uuid[]) GROUP BY "set_id"`,
      [setIds],
    );
    return new Map(rows.map(({ set_id, ...counts }) => [set_id, counts]));
  }
}
