import { Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { RefreshTokenRepository } from "engine/modules/identity/database/repositories/refresh-token.repository.ts";
import { authCronTimeZone } from "engine/shared/environment/identity.ts";

const SESSION_HYGIENE_LOCK = 812_001;

/**
 * Session hygiene, nightly — the retention half of "we keep IP + user-agent only as long as
 * needed" (GDPR art. 5(1)(e), and what the privacy notice promises).
 *
 * A `refresh_tokens` row carries the client IP and user-agent it was granted from. That data is
 * needed for the life of the session (replay detection, "sign out everywhere") — but once the
 * token has EXPIRED it can never be presented again (the expiry check rejects it before any
 * chain logic), so the row, and the network identifiers on it, have no further purpose. Left
 * alone the table grows without bound and holds those identifiers forever; this deletes the
 * dead rows so the identifiers age out with the sessions they belonged to.
 *
 * Each replica schedules the sweep. An advisory lock elects one runner per tick.
 * Refresh tokens are global, so this job needs no tenant frame.
 *
 * `server_sessions.remote_ip` (the plugin link's diagnostic IP) is a separate, lower-volume
 * table under a tenant-scoped repository and is left for its own sweep.
 */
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
      // Cutoff = now: an expired token is already unusable, so there is no grace window to keep.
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
