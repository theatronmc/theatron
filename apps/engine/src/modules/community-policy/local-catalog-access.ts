import { GESTURE_CATALOG, GESTURE_TALK_ID } from "@apeyron-engineering/shared-types";
import type { CatalogAccess, CatalogLocks } from "engine/modules/authoring";

export class LocalCatalogAccess implements CatalogAccess {
  readonly previewUnavailableSkins = false;

  async locksFor(): Promise<CatalogLocks> {
    return {
      skins: { owned: new Set(), unlockers: new Map() },
      clips: new Map(GESTURE_CATALOG.filter((clip) => clip.id !== GESTURE_TALK_ID).map((clip) => [clip.id, []])),
    };
  }
}
