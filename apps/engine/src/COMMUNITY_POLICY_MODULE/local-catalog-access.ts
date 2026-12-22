import { GESTURE_CATALOG, GESTURE_TALK_ID } from "@apeyron-engineering/shared-types";
import type { CatalogAccess } from "../AUTHORING_MODULE/ports/catalog-access.port.ts";
import type { CatalogLocks } from "../AUTHORING_MODULE/domain/catalog-locks.ts";

export class LocalCatalogAccess implements CatalogAccess {
  readonly previewUnavailableSkins = false;

  async locksFor(): Promise<CatalogLocks> {
    return {
      skins: { owned: new Set(), unlockers: new Map() },
      clips: new Map(GESTURE_CATALOG.filter((clip) => clip.id !== GESTURE_TALK_ID).map((clip) => [clip.id, []])),
    };
  }
}
