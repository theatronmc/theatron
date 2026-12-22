import { Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { RefreshTokenRepository } from "engine/modules/identity/database/repositories/refresh-token.repository.ts";
import { authCronTimeZone } from "engine/shared/environment/identity.ts";

const SESSION_HYGIENE_LOCK = 812_001;

@Injectable()
export class SessionHygieneCron {
  private readonly logger = new Logger(SessionHygieneCron.name);

  constructor(private readonly refreshTokens: RefreshTokenRepository) {}

  @Cron("15 4 * * *", {
    name: "identity-session-hygiene",
    timeZone: authCronTimeZone(),
  })
  async pruneExpiredSessions(): Promise<void> {
    let held = false;
    try {
      held = await this.refreshTokens.tryMaintenanceLock(SESSION_HYGIENE_LOCK);
      if (!held) return;
      const removed = await this.refreshTokens.deleteExpiredBefore(new Date());
      if (removed > 0) {
        this.logger.log(`Pruned ${removed} expired refresh token(s)`);
      }
    } catch (e) {
      this.logger.error(`Session hygiene sweep failed: ${(e as Error).message}`);
    } finally {
      if (held) {
        await this.refreshTokens.releaseMaintenanceLock(SESSION_HYGIENE_LOCK).catch(() => undefined);
      }
    }
  }
}
