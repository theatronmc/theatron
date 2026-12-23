import { UnprocessableEntityException } from "@nestjs/common";
import {
  incompatibleNewConnections,
  repeatedNewConditions,
  type BookPageBody,
  type VocabularyRoot,
} from "@apeyron-engineering/shared-types";

export const PAGE_CONNECTION_INCOMPATIBLE = "flow-page.connection-incompatible";

const runsUnder = (root: string) => (node: string) => `${node} cannot run under ${root}.`;

const REFUSAL: Record<VocabularyRoot, (node: string) => string> = {
  "npc-trigger": runsUnder("an NPC trigger"),
  "region-trigger": runsUnder("a region trigger"),
  "point-trigger": runsUnder("a point trigger"),
  "spawn-trigger": runsUnder("a spawn trigger"),
  "global-event": runsUnder("a global event"),
  "quest-completion": runsUnder("a Quest's completion"),
  "quest-condition": (node) =>
    `${node} cannot be used in a Quest's Active when / Completed when: only Story conditions fit there.`,
};

/**
 * Refuses a Flow Page write that gains a connection whose nodes cannot run under the Roots upstream of it, or a
 * second condition on an If / Else.
 * `previous` is the stored body, or null for a page being created. A connection the stored page already held is
 * not judged, so a page that predates the rule keeps saving; publishing is what refuses it.
 */
export function assertNoIncompatibleNewConnection(previous: BookPageBody | null, next: BookPageBody): void {
  const [first, ...others] = incompatibleNewConnections(previous, next);
  if (!first) return assertNoRepeatedCondition(previous, next);
  const { edge, reason } = first;
  const node = `The "${reason.nodeType}" node ${reason.nodeId}`;
  const more = others.length ? ` ${others.length} more new connection(s) on this page are incompatible too.` : "";
  throw new UnprocessableEntityException({
    code: PAGE_CONNECTION_INCOMPATIBLE,
    message:
      `${REFUSAL[reason.rootKind](node)} ` +
      `Connect a node that fits there, or remove the connection ${edge.id}.${more}`,
    pageId: next.pageId,
    edgeId: edge.id,
    reason,
  });
}

function assertNoRepeatedCondition(previous: BookPageBody | null, next: BookPageBody): void {
  const [edge] = repeatedNewConditions(previous, next);
  if (!edge) return;
  throw new UnprocessableEntityException({
    code: PAGE_CONNECTION_INCOMPATIBLE,
    message:
      `The If / Else ${edge.target} already reads a condition, and it can read only one. ` +
      `Join the conditions with All or Any, or remove the connection ${edge.id}.`,
    pageId: next.pageId,
    edgeId: edge.id,
  });
}
