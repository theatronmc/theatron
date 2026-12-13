import { TypeOrmModule } from "@nestjs/typeorm";
import { DataSource } from "typeorm";
import { communityDatabase, assertCommunityHead } from "./database.ts";

export function communityOrm(url: string) {
  const database = communityDatabase(url);
  return TypeOrmModule.forRootAsync({
    useFactory: () => ({ ...database, retryAttempts: 1 }),
    dataSourceFactory: async () => {
      const db = await new DataSource(database).initialize();
      try {
        await assertCommunityHead(db);
        return db;
      } catch (error) {
        await db.destroy();
        throw error;
      }
    },
  });
}
