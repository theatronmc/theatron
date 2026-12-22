import {
  CONTENT_KIND,
  crowdFields,
  npcPlacementIdentity,
  populationKey,
  projectNpcNodes,
  type AuthoringResourceDiagnostic,
  type NpcCaptureRows,
  type NpcPageBody,
} from "@apeyron-engineering/shared-types";
import { populationCrowdSchema } from "engine/modules/authoring/modules/kinds/population.module.ts";
import type { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";
import { npcPlacementSchema } from "engine/modules/authoring/schemas/npc-placement.schema.ts";
import { admitPages, type PageClashes, type PageKeyClaim } from "./page-admission.ts";

export interface StoredNpcKeys {
  components: ReadonlySet<string>;
  placements: ReadonlySet<string>;
  conversations: ReadonlySet<string>;
}

export const NO_STORED_NPC_KEYS: StoredNpcKeys = {
  components: new Set(),
  placements: new Set(),
  conversations: new Set(),
};

export function storedNpcKeys(stored: {
  componentKeys: readonly string[];
  conversationAggregate?: Record<string, unknown>;
  placementKeys: readonly string[];
}): StoredNpcKeys {
  const aggregate = Array.isArray(stored.conversationAggregate?.conversations)
    ? stored.conversationAggregate.conversations
    : [];
  return {
    components: new Set(stored.componentKeys),
    placements: new Set(stored.placementKeys),
    conversations: new Set([
      ...stored.componentKeys
        .filter((key) => key.startsWith("conversation:"))
        .map((key) => key.slice("conversation:".length)),
      ...aggregate.flatMap((entry: unknown) =>
        typeof (entry as { id?: unknown })?.id === "string" ? [(entry as { id: string }).id] : [],
      ),
    ]),
  };
}

export const NPC_IS_A_PAGE =
  "An NPC is a Flow Book page: create it on the map, in the Flow Book or with create_npc_page.";

const NPC_PAGE_CLASHES: PageClashes = {
  conflict: {
    code: "npc-page.key-conflict",
    message: (key) => `The NPC page uses the key ${key}, which is already used by content on the server.`,
  },
  duplicate: { code: "npc-page.key-duplicate", message: (key) => `The key ${key} appears on another NPC page.` },
};

export function admitNpcPages(
  pages: readonly NpcPageBody[],
  stored: StoredNpcKeys,
): { rows: NpcCaptureRows; diagnostics: AuthoringResourceDiagnostic[] } {
  const candidates = pages.flatMap((page) => {
    const projection = projectNpcNodes([page]);
    return projection.ok ? [{ page, rows: projection.rows, claims: claimedRowKeys(projection.rows, stored) }] : [];
  });
  const { admitted, diagnostics } = admitPages(candidates, NPC_PAGE_CLASHES);
  const rows: NpcCaptureRows = {
    definitions: [],
    placements: [],
    programs: [],
    owners: [],
    dialogues: [],
    populations: [],
  };
  for (const { rows: pageRows } of admitted) {
    rows.definitions.push(...pageRows.definitions);
    rows.placements.push(...pageRows.placements);
    rows.programs.push(...pageRows.programs);
    rows.owners.push(...pageRows.owners);
    rows.dialogues.push(...pageRows.dialogues);
    rows.populations.push(...pageRows.populations);
  }
  return { rows, diagnostics };
}

function claimedRowKeys(rows: NpcCaptureRows, stored: StoredNpcKeys): PageKeyClaim[] {
  return [
    ...rows.definitions.map((row) => ({
      token: `definition ${row.key}`,
      key: row.key,
      held: stored.components.has(row.key),
    })),
    ...rows.placements.flatMap((row) => {
      const identity = npcPlacementIdentity(row.key, row.body.key);
      return [
        { token: `placement ${row.key}`, key: row.key, held: stored.placements.has(row.key) },
        { token: `npc ${identity}`, key: identity, held: false },
      ];
    }),
    ...rows.dialogues.map((row) => ({
      token: `dialogue ${row.body.conversation.id}`,
      key: row.key,
      held: stored.conversations.has(row.body.conversation.id),
    })),
    ...rows.populations.map((row) => ({
      token: `population ${populationKey(row)}`,
      key: populationKey(row),
      held: false,
    })),
  ];
}

export function npcPageConversationIssues(
  pages: readonly NpcPageBody[],
  storedConversations: ReadonlySet<string>,
): AuthoringResourceDiagnostic[] {
  const dialogues = new Set([
    ...storedConversations,
    ...pages.flatMap((page) =>
      page.nodes.flatMap((node) => {
        const id =
          node.nodeType === "dialogue" ? (node.config.conversation as { id?: unknown } | undefined)?.id : undefined;
        return typeof id === "string" ? [id] : [];
      }),
    ),
  ]);
  return pages.flatMap((page) =>
    page.nodes.flatMap((node, index) => {
      const id = node.config.conversationId;
      if (node.nodeType !== "action.conversation" || (typeof id === "string" && dialogues.has(id))) return [];
      return [
        {
          code: "npc-page.conversation-missing",
          path: `pages.${page.pageId}.nodes.${index}.config.conversationId`,
          message: "The node opens a dialogue that does not exist.",
          details: { pageId: page.pageId, conversationId: typeof id === "string" ? id : null },
        },
      ];
    }),
  );
}

export function npcPageRowIssues(page: NpcPageBody, kinds: ContentKindRegistry): AuthoringResourceDiagnostic[] {
  const projection = projectNpcNodes([page]);
  if (!projection.ok) return [];
  const indexes = (type: string) => page.nodes.flatMap((node, index) => (node.nodeType === type ? [index] : []));
  const characters = indexes("npc");
  const placements = indexes("placement");
  const dialogues = indexes("dialogue");
  const checked = [
    ...projection.rows.definitions.map((row, at) => ({
      index: characters[at],
      result: kinds.get(CONTENT_KIND.NPC).schema.safeParse(row.body),
    })),
    ...indexes("crowd").map((index) => ({
      index,
      result: populationCrowdSchema.safeParse(crowdFields(page.nodes[index]?.config ?? {})),
    })),
    ...projection.rows.placements.map((row, at) => ({
      index: placements[at],
      result: npcPlacementSchema.safeParse(row.body),
    })),
    ...projection.rows.dialogues.map((row, at) => ({
      index: dialogues[at],
      result: kinds.get(CONTENT_KIND.GLOBAL_FLOW).schema.safeParse(row.body),
    })),
  ];
  return checked.flatMap(({ index, result }) =>
    (result.error?.issues ?? []).map((issue) => ({
      code: "npc-page.row-invalid",
      path: `pages.${page.pageId}.nodes.${index}`,
      message: issue.message,
      details: { pageId: page.pageId, field: issue.path.join(".") },
    })),
  );
}
