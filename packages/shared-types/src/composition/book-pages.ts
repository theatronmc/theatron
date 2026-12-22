import { flowPageNodeSpec, type FlowNodeSpec, type FlowPageBody, type FlowPageNode } from "../flow";
import { kindCharacter, type CharacterPageBody, type CharacterPageKind } from "./character-page";
import { NPC_PAGE_KIND, NPC_PAGE_NODE_SPECS, type NpcPageBody } from "./npc-page";
import { PLACE_PAGE_KINDS, type PlacePageBody } from "./place-page";

/**
 * A Flow Book page as stored: a gameplay page, or a character page — an NPC's (Sprint 154b), or a
 * Region's, a Point's or a Spawn's (Sprint 155).
 */
export type BookPageBody = FlowPageBody | CharacterPageBody;

/** A stored page as `bookPage` tells it: an NPC page, a place page, or a gameplay page. */
export type BookPageView =
  | { kind: "npc"; page: NpcPageBody }
  | { kind: "place"; page: PlacePageBody }
  | { kind: "gameplay"; page: FlowPageBody };

/**
 * A stored page told apart by what it holds, never by its chapter: a character page by its kind's
 * stem (`characterPageKindOf`, an NPC first) — an NPC page, or a Region's, Point's or Spawn's place
 * page (Sprint 155b) — else a gameplay page. A gameplay page names every edge's ports (the
 * `flow-page` kind refuses one that does not), which is what makes it a `FlowPageBody`.
 */
export function bookPage(page: BookPageBody): BookPageView {
  const kind = characterPageKindOf(page);
  return kind ? { kind: kind.stem, page: page as CharacterPageBody } : { kind: "gameplay", page: page as FlowPageBody };
}

/** Module inputs may overlap: a page can contribute to every module it contains. */
export function partitionBookPages(pages: readonly BookPageBody[]): {
  flowPages: FlowPageBody[];
  npcPages: NpcPageBody[];
  placePages: PlacePageBody[];
} {
  return {
    flowPages: [...pages] as FlowPageBody[],
    npcPages: pages.filter((page) =>
      page.nodes.some((node) => ["npc", "crowd", "placement", "population", "dialogue"].includes(node.nodeType)),
    ) as NpcPageBody[],
    placePages: pages.filter((page) =>
      page.nodes.some((node) => ["region", "area", "point", "spawn"].includes(node.nodeType)),
    ) as PlacePageBody[],
  };
}

/** Every kind of character page, an NPC's first: a page holding an NPC is an NPC page, whatever else it holds. */
export const CHARACTER_PAGE_KINDS: readonly CharacterPageKind[] = [NPC_PAGE_KIND, ...Object.values(PLACE_PAGE_KINDS)];

/** The kind of character page a page is, by what it holds; none for a gameplay page. */
export function characterPageKindOf(page: { nodes: readonly FlowPageNode[] }): CharacterPageKind | undefined {
  return CHARACTER_PAGE_KINDS.find((kind) => kindCharacter(page, kind) !== undefined);
}

const CHARACTER_PAGE_NODE_SPECS = [
  ...NPC_PAGE_NODE_SPECS,
  ...Object.values(PLACE_PAGE_KINDS).flatMap((kind) => kind.nodeSpecs),
];

/** A Flow Book node's spec, for its label: a gameplay page's, else a character page's (Sprint 154e, 155). */
export function bookNodeSpec(type: string): Pick<FlowNodeSpec, "type" | "label"> | undefined {
  return flowPageNodeSpec(type) ?? CHARACTER_PAGE_NODE_SPECS.find((spec) => spec.type === type);
}
