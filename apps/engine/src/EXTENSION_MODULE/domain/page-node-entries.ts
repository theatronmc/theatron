import {
  extensionEntryNodeCategory,
  extensionEntryNodeConfigFromCatalogItem,
  extensionEntryNodeSpec,
  triggerPlayerAttribution,
  extensionEntrySnapshotPorts,
  extensionEventPlayerAttribution,
  type ExtensionEntryNodeRole,
  type FlowPageExtensionCatalogItem,
  type FlowPageNode,
} from "@apeyron-engineering/shared-types";
import {
  EXTENSION_AVAILABILITY_CODES,
  extensionDigest,
  type ExtensionDiagnostic,
  type ExtensionNodeSummary,
} from "@apeyron-engineering/shared-types/extensions";
import { flowPageNodePath, type ExtensionPageNodeSource } from "../../AUTHORING_MODULE/ports/flow-page-paths.port.ts";
import type { SelectedEntryRow } from "../database/repositories/server-extension-desired.repository.ts";

const INTERNAL_ROOT_EVENTS = new Set([
  "theatron:conversation.speaker-called",
  "theatron:gameplay.called",
  "theatron:gameplay.global-called",
  "theatron:gameplay.npc-called",
  "theatron:logic.called",
  "theatron:quest.completion-called",
  "theatron:quest.completion-server-called",
]);

const FIRST_PARTY_PAGE_EVENTS = new Set([
  "example:arrival",
  "theatron:blocks.break",
  "theatron:blocks.click",
  "theatron:blocks.place",
  "theatron:item.block-interact",
  "theatron:item.break",
  "theatron:item.consume",
  "theatron:item.drop",
  "theatron:item.equip",
  "theatron:item.furniture-interact",
  "theatron:item.furniture-occupancy",
  "theatron:item.furniture-state",
  "theatron:item.hit",
  "theatron:item.interact",
  "theatron:item.kill",
  "theatron:item.pickup",
  "theatron:item.place",
  "theatron:item.projectile-hit",
  "theatron:item.unequip",
  "theatron:player.join",
  "theatron:quest.completed",
  "theatron:quest.objective-completed",
  "theatron:quest.objective-progressed",
  "theatron:quest.started",
  "theatron:quest.status-changed",
  "theatron:regions.enter",
  "theatron:regions.exit",
]);

type CandidateEntry = { id: string; family: string; scopes: readonly string[]; origin: "local" | "first-party" };
type CatalogSummary = Pick<ExtensionNodeSummary, "entryId" | "family" | "scopes" | "origin">;

function pageNodeRole(entry: CandidateEntry): ExtensionEntryNodeRole | undefined {
  if (
    [
      "theatron:gameplay.forward-event",
      "theatron:gameplay.event-is-output",
      "theatron:gameplay.event-boolean-value",
    ].includes(entry.id)
  )
    return undefined;
  if (!entry.scopes.includes("player") && !entry.scopes.includes("server")) return undefined;
  switch (entry.family) {
    case "action":
    case "condition":
    case "value":
      return entry.family;
    case "event":
      return classifyPageEvent(entry.id, entry.origin) === "page" ? "event" : undefined;
  }
  return undefined;
}

export function classifyPageEvent(id: string, origin: CandidateEntry["origin"]): "internal" | "page" | undefined {
  if (INTERNAL_ROOT_EVENTS.has(id)) return "internal";
  if (FIRST_PARTY_PAGE_EVENTS.has(id) || origin === "local") return "page";
  return undefined;
}

export function isPageNodeCandidate({ entryId, family, scopes, origin }: CatalogSummary): boolean {
  return pageNodeRole({ id: entryId, family, scopes, origin }) !== undefined;
}

export function pageNodeCatalogItem(
  summary: Pick<ExtensionNodeSummary, "extensionTitle" | "extensionVersion">,
  row: SelectedEntryRow,
): FlowPageExtensionCatalogItem | undefined {
  const { entry } = row;
  const role = pageNodeRole({ ...entry, origin: row.origin });
  if (!role) return undefined;
  const scopes = entry.scopes.filter((scope) => scope === "player" || scope === "server");
  const item: FlowPageExtensionCatalogItem = {
    extensionId: row.extensionId,
    extensionTitle: summary.extensionTitle,
    extensionVersion: row.version,
    origin: row.origin,
    releaseId: row.releaseId,
    entryId: entry.id,
    label: entry.presentation.label,
    description: entry.presentation.description,
    revision: entry.revision,
    entrySha256: extensionDigest(entry),
    role,
    scopes,
    ...(role === "event" && { playerAttribution: extensionEventPlayerAttribution(scopes) }),
    requiresPlayerEvent: role !== "event" && !entry.scopes.includes("server"),
    ports: extensionEntrySnapshotPorts(entry),
    configuration: entry.configuration,
    presentation: entry.presentation,
  };
  const spec = extensionEntryNodeSpec({ ...extensionEntryNodeConfigFromCatalogItem(item) });
  return spec?.category === extensionEntryNodeCategory(role) ? item : undefined;
}

export function pageNodeEntryIssue(
  source: ExtensionPageNodeSource,
  row: SelectedEntryRow | undefined,
  trigger?: Pick<FlowPageNode, "nodeType" | "config">,
): ExtensionDiagnostic | undefined {
  const { node } = source;
  const details = {
    extensionId: node.extensionId,
    entryId: node.entryId,
    origin: node.origin,
    sourcePageId: source.pageId,
    sourcePageLabel: source.label,
    sourceNodeId: source.nodeId,
    sourceNodeLabel: node.label,
  };
  const problem = (code: string, message: string): ExtensionDiagnostic => ({
    code,
    message,
    path: flowPageNodePath(source),
    details,
  });
  if (!row)
    return problem(
      EXTENSION_AVAILABILITY_CODES.missing,
      `The extension ${node.extensionId} is no longer available on this server.`,
    );
  const { entry } = row;
  const role = pageNodeRole({ ...entry, origin: row.origin });
  if (!role) return problem("extension.entry-family", `The entry ${node.entryId} cannot run in Flow Pages.`);
  if (
    row.extensionId !== node.extensionId ||
    row.origin !== node.origin ||
    entry.revision !== node.revision ||
    extensionDigest(entry) !== node.entrySha256 ||
    extensionDigest(extensionEntrySnapshotPorts(entry)) !== extensionDigest(node.ports) ||
    extensionDigest(entry.scopes.filter((scope) => scope === "player" || scope === "server")) !==
      extensionDigest(node.scopes)
  ) {
    return problem("extension.entry-changed", `Update the node to the current definition of ${node.entryId}.`);
  }
  if (
    trigger &&
    role !== "event" &&
    !entry.scopes.includes("server") &&
    triggerPlayerAttribution(trigger) !== "required"
  ) {
    return problem("extension.scope", `Start ${node.label} from an event that always has a player.`);
  }
  return undefined;
}
