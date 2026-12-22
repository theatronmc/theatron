import type { UpdateServerDto } from "engine/modules/core/dtos/server.dto.ts";

/**
 * Writes a server's row and its settings together, in one transaction. The server row is core's;
 * the settings component stored beside it belongs to a higher module, which implements this port.
 */
export abstract class ServerSettingsWriter {
  abstract updateServerAndSettings(serverId: string, patch: UpdateServerDto): Promise<void>;
}
