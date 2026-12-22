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

/**
 * What a composition's stored rows already hold, as an NPC page may collide with it: every row key,
 * and the stored dialogues' ids. No stored row is an NPC any more (Sprint 154d), so an NPC's runtime
 * identity is the pages' own to keep unique.
 */
export interface StoredNpcKeys {
  components: ReadonlySet<string>;
  placements: ReadonlySet<string>;
  /** The stored dialogues' ids, the retired `server:conversations` aggregate's included. */
  conversations: ReadonlySet<string>;
}

/** Nothing stored: pages admitted against it clash only with one another. */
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

/** The answer to a write of a legacy NPC row: an NPC is its page (Sprint 154d). */
export const NPC_IS_A_PAGE =
  "An NPC is a Flow Book page: create it on the map, in the Flow Book or with create_npc_page.";

const NPC_PAGE_CLASHES: PageClashes = {
  conflict: {
    code: "npc-page.key-conflict",
    message: (key) => `The NPC page uses the key ${key}, which is already used by content on the server.`,
  },
  duplicate: { code: "npc-page.key-duplicate", message: (key) => `The key ${key} appears on another NPC page.` },
};

/**
 * The NPC pages a composition publishes beside its stored rows (Sprint 154b), by the one rule capture
 * and the extension resource readers share (`admitPages`): each page is projected on its own, and a
 * page any of whose keys — its character's or a placement's row key held by a stored row or another
 * page, a dialogue's id held by a stored dialogue or another page, a placement's runtime identity held
 * by another page — contributes nothing, each clash reported on it. The other pages are untouched.
 */
export function admitNpcPages(
  pages: readonly NpcPageBody[],
  stored: StoredNpcKeys,
): { rows: NpcCaptureRows; diagnostics: AuthoringResourceDiagnostic[] } {
  const candidates = pages.flatMap((page) => {
    const projection = projectNpcNodes([page]);
    // A page that breaks its own rules never got here: the kind refused it at save and capture.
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
        // No stored row is an NPC: a runtime identity only ever clashes with another page's.
        { token: `npc ${identity}`, key: identity, held: false },
      ];
    }),
    ...rows.dialogues.map((row) => ({
      token: `dialogue ${row.body.conversation.id}`,
      key: row.key,
      held: stored.conversations.has(row.body.conversation.id),
    })),
    // A module that still holds its own crowd is capture's to refuse, where the Region is read.
    ...rows.populations.map((row) => ({
      token: `population ${populationKey(row)}`,
      key: populationKey(row),
      held: false,
    })),
  ];
}

/**
 * Every `action.conversation` on an NPC page opens a dialogue that exists — on the page, on another
 * NPC page, or stored — the check today's scoped save makes (Sprint 154c).
 */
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

/**
 * An NPC page's rows held to the rules today's rows are saved by (Sprint 154b) — the character by the
 * `npc` kind, each dialogue by the `global-flow` kind, each placement by the NPC placement schema, a
 * population's crowd by its module's schema (Sprint 154e-3) — which are stricter than the families'
 * grammar (scale bounds, key shapes, inhabitant profiles). One diagnostic per offending field, on its
 * node.
 */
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
