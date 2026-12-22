import type { ContentCapabilityCatalog, NpcCapabilityCatalog } from "@apeyron-engineering/shared-types";

export abstract class ServerReports {
  abstract recordLastSeen(id: string, at: Date): Promise<void>;
  abstract recordContentCapabilities(id: string, catalog: ContentCapabilityCatalog): Promise<void>;
  abstract recordNpcCapabilities(id: string, catalog: NpcCapabilityCatalog): Promise<void>;
}
