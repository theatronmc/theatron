import { flowPageNodeSpec, type FlowNodeSpec, type FlowPageBody, type FlowPageNode } from "../flow";
import { kindCharacter, type CharacterPageBody, type CharacterPageKind } from "./character-page";
import { NPC_PAGE_KIND, NPC_PAGE_NODE_SPECS, type NpcPageBody } from "./npc-page";
import { PLACE_PAGE_KINDS, type PlacePageBody } from "./place-page";

export type BookPageBody = FlowPageBody | CharacterPageBody;

export type BookPageView =
  | { kind: "npc"; page: NpcPageBody }
  | { kind: "place"; page: PlacePageBody }
  | { kind: "gameplay"; page: FlowPageBody };

export function bookPage(page: BookPageBody): BookPageView {
  const kind = characterPageKindOf(page);
  return kind ? { kind: kind.stem, page: page } : { kind: "gameplay", page: page as FlowPageBody };
}

export function partitionBookPages(pages: readonly BookPageBody[]): {
  flowPages: FlowPageBody[];
  npcPages: NpcPageBody[];
  placePages: PlacePageBody[];
} {
  return {
    flowPages: [...pages] as FlowPageBody[],
    npcPages: pages.filter((page) =>
      page.nodes.some((node) => ["npc", "crowd", "placement", "population", "dialogue"].includes(node.nodeType)),
    ),
    placePages: pages.filter((page) =>
      page.nodes.some((node) => ["region", "area", "point", "spawn"].includes(node.nodeType)),
    ),
  };
}

export const CHARACTER_PAGE_KINDS: readonly CharacterPageKind[] = [NPC_PAGE_KIND, ...Object.values(PLACE_PAGE_KINDS)];

export function characterPageKindOf(page: { nodes: readonly FlowPageNode[] }): CharacterPageKind | undefined {
  return CHARACTER_PAGE_KINDS.find((kind) => kindCharacter(page, kind) !== undefined);
}

const CHARACTER_PAGE_NODE_SPECS = [
  ...NPC_PAGE_NODE_SPECS,
  ...Object.values(PLACE_PAGE_KINDS).flatMap((kind) => kind.nodeSpecs),
];

export function bookNodeSpec(type: string): Pick<FlowNodeSpec, "type" | "label"> | undefined {
  return flowPageNodeSpec(type) ?? CHARACTER_PAGE_NODE_SPECS.find((spec) => spec.type === type);
}
