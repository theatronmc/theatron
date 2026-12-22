import { Injectable } from "@nestjs/common";
import { npcKeyCandidate, summarizeNpcPage, type NpcPageSummary } from "@apeyron-engineering/shared-types";
import { CharacterPageRepository } from "engine/modules/authoring/database/repositories/character-page.repository.ts";
import { requireFlowBookBody } from "engine/modules/authoring/database/repositories/flow-book-state.ts";

/** The NPCs chapter as a list (Sprint 154c): each NPC page's character and placements, in book order. */
@Injectable()
export class NpcPageIndexService {
  constructor(private readonly pages: CharacterPageRepository) {}

  async list(compositionId: string): Promise<NpcPageSummary[]> {
    const { book, pages } = await this.pages.readIndex(compositionId);
    if (!book) return [];
    const byId = new Map(pages.map((stored) => [stored.page.pageId, stored]));
    return requireFlowBookBody(book.body).pages.flatMap((entry) => {
      const stored = byId.get(entry.id);
      return stored
        ? stored.page.nodes
            .filter((node) => node.nodeType === "npc" || node.nodeType === "crowd")
            .map((node) => summarizeNpcPage(stored.page, entry.label, stored.row.lockVersion, node.id))
        : [];
    });
  }

  /**
   * A key for a new NPC, numbered past every key in use. A concurrent create may take the same one;
   * the save then refuses the second page (`npc-page.key-duplicate`).
   */
  async allocateKey(compositionId: string, label: string): Promise<string> {
    const taken = await this.pages.npcKeysInUse(compositionId);
    let attempt = 1;
    while (taken.has(npcKeyCandidate(label, attempt))) attempt++;
    return npcKeyCandidate(label, attempt);
  }
}
