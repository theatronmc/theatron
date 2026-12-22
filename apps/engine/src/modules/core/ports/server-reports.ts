import type { ContentCapabilityCatalog, NpcCapabilityCatalog } from "@apeyron-engineering/shared-types";

/** What a linked server's plugin reports about itself, kept on the server's row. */
export abstract class ServerReports {
  /** Stamps the moment the server's link last closed. */
  abstract recordLastSeen(id: string, at: Date): Promise<void>;
  /** Stores the content capability catalog the plugin reported. */
  abstract recordContentCapabilities(id: string, catalog: ContentCapabilityCatalog): Promise<void>;
  /** Stores the NPC capability catalog the plugin reported. */
  abstract recordNpcCapabilities(id: string, catalog: NpcCapabilityCatalog): Promise<void>;
}
