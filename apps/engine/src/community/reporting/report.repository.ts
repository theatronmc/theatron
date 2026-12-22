import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import type { ReportCounts } from "./report.ts";

@Injectable()
export class ReportRepository {
  constructor(private readonly db: DataSource) {}

  async counts(at: Date): Promise<ReportCounts> {
    const [row] = await this.db.query<ReportCounts[]>(
      `
      WITH bounds AS (
        SELECT ($1::timestamptz AT TIME ZONE 'UTC')::date AS cutoff
      )
      SELECT (
        SELECT count(DISTINCT server_id)::int FROM server_online_days, bounds
        WHERE day >= cutoff - 7 AND day < cutoff
      ) AS "activeServers",
      count(*) FILTER (WHERE status = 'applied')::int AS applied,
      count(*) FILTER (WHERE status = 'failed')::int AS failed
      FROM deployment_deliveries, bounds
      WHERE updated_at >= ((cutoff - 7)::timestamp AT TIME ZONE 'UTC')
        AND updated_at < (cutoff::timestamp AT TIME ZONE 'UTC')
    `,
      [at],
    );
    if (!row) throw new Error("Missing installation counts");
    return row;
  }
}
