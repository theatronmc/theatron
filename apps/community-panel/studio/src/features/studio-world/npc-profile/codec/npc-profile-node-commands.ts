import {
  pageNodeCommandsBetween,
  type BookPageBody,
  type PageNodeCommandBatchRequest,
  type PageNodeCommandRequest,
} from "@apeyron-engineering/shared-types";
import type { CompositionSaveUnitInput } from "@/features/authoring-kernel/save-units/contract";
import type { WorldMap } from "@/features/authoring-kernel/world-model/domain/model";
import { npcProfileCharacterMarker, type NpcProfileCatalogSnapshot } from "./npc-profile-projection";

export function npcProfileNodeCommands(
  snapshot: NpcProfileCatalogSnapshot,
  save: CompositionSaveUnitInput,
): Omit<PageNodeCommandRequest, "requestId"> | null {
  const focus = snapshot.focus;
  if (focus?.kind !== "page") return null;
  if (
    save.createComponents.length ||
    save.deleteComponents.length ||
    save.createPlacements.length ||
    save.updatePlacements.length ||
    save.deletePlacements.length ||
    save.updateComponents.some((update) => update.id !== focus.page.id && update.id !== focus.book.id)
  ) {
    throw new Error("The change requires another Book operation.");
  }
  const update = save.updateComponents.find((entry) => entry.id === focus.page.id);
  if (!update?.input.body) throw new Error("The change doesn't contain the NPC node.");
  return {
    pageId: focus.page.body.pageId,
    expectedPageRevision: focus.page.lockVersion,
    expectedBookRevision: focus.book.lockVersion,
    commands: pageNodeCommandsBetween(focus.page.body, update.input.body as BookPageBody),
  };
}

/** Build the Book command for deleting the NPC page when its sole character leaves the draft. */
export function npcProfilePageRemoval(
  snapshot: NpcProfileCatalogSnapshot,
  map: WorldMap,
): Omit<PageNodeCommandBatchRequest, "requestId"> | null {
  const focus = snapshot.focus;
  if (focus?.kind !== "page") return null;
  if (npcProfileCharacterMarker(snapshot, map)) return null;
  if (focus.page.body.nodes.filter((node) => node.nodeType === "npc").length > 1)
    throw new Error("The page contains more than one character: delete it from the Book.");
  return {
    expectedBookRevision: focus.book.lockVersion,
    bookCommands: [
      { type: "page.remove", pageId: focus.page.body.pageId, expectedPageRevision: focus.page.lockVersion },
    ],
    pages: [],
  };
}
