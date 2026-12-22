import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";

@Injectable()
export class SettingsRepository {
  constructor(private readonly db: DataSource) {}

  async enabled(): Promise<boolean> {
    const [row] = await this.db.query<{ enabled: boolean }[]>(
      "SELECT enabled_since IS NOT NULL AS enabled FROM community_reporting WHERE singleton",
    );
    return row?.enabled === true;
  }

  async setEnabled(enabled: boolean) {
    await this.db.query(
      `
      UPDATE community_reporting
      SET enabled_since = CASE WHEN $1 THEN COALESCE(enabled_since, now()) END,
          last_window = CASE WHEN $1 THEN last_window END
      WHERE singleton
    `,
      [enabled],
    );
  }

  async reserve(cutoff: Date): Promise<boolean> {
    const rows = await this.db.query<unknown[]>(
      `
      WITH claimed AS (
        UPDATE community_reporting SET last_window = $1
        WHERE singleton AND enabled_since IS NOT NULL
          AND GREATEST(enabled_since, last_window) <= $1::timestamptz - interval '168 hours'
        RETURNING singleton
      ) SELECT * FROM claimed
    `,
      [cutoff],
    );
    return rows.length === 1;
  }

  async whileCurrent(cutoff: Date, deliver: () => Promise<void>): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const current = await tx.query<unknown[]>(
        `
        SELECT singleton FROM community_reporting WHERE singleton
          AND last_window = $1 AND enabled_since <= $1::timestamptz - interval '168 hours'
        FOR UPDATE
      `,
        [cutoff],
      );
      if (!current.length) return false;
      await deliver();
      return true;
    });
  }
}
