import type { BookCommand } from "./book-commands";
import type { BookPageBody } from "./book-pages";
import type { FlowPageNode, FlowPageEdge, FlowPageViewport } from "../flow";
import { FLOW_BOOK_CANVAS_LIMITS } from "./graph-contract";
import { canonicalJson } from "../runtime-snapshot";

/** The same edits are assembled by forms, the canvas and AI. Config replacement is explicit. */
export type PageNodeCommand =
  | {
      type: "node.instantiate";
      temporaryId: string;
      nodeType: string;
      config: Record<string, unknown>;
      x: number;
      y: number;
    }
  | { type: "node.create"; node: FlowPageNode }
  | { type: "node.configure"; nodeId: string; config: Record<string, unknown> }
  | { type: "node.metadata"; nodeId: string; authoringMetadata: NonNullable<FlowPageNode["authoringMetadata"]> | null }
  | { type: "node.position"; nodeId: string; x: number; y: number }
  | { type: "node.remove"; nodeId: string }
  | {
      type: "edge.instantiate";
      temporaryId: string;
      edge: Omit<FlowPageEdge, "id"> & { sourcePort: string; targetPort: string; waitSeconds?: number };
    }
  | { type: "edge.connect"; edge: FlowPageEdge & { waitSeconds?: number } }
  | { type: "edge.remove"; edgeId: string }
  | { type: "page.viewport"; viewport: FlowPageViewport };

/** A complete replacement of a maximum-sized graph remains one atomic batch. */
export const PAGE_NODE_COMMAND_LIMIT = 2048;

/** Translate a local editor draft into explicit operations; removals never cascade implicitly. */
export function pageNodeCommandsBetween(before: BookPageBody, after: BookPageBody): PageNodeCommand[] {
  if (before.pageId !== after.pageId || before.schemaVersion !== after.schemaVersion)
    throw new Error("Page identity and schema version cannot change through node commands.");
  const commands: PageNodeCommand[] = [];
  const previous = new Map(before.nodes.map((node) => [node.id, node]));
  const next = new Map(after.nodes.map((node) => [node.id, node]));
  const replaced = new Set(
    before.nodes
      .filter((node) => !next.has(node.id) || next.get(node.id)!.nodeType !== node.nodeType)
      .map((node) => node.id),
  );
  const edges = new Map(after.edges.map((edge) => [edge.id, edge]));
  const removedEdges = new Set<string>();
  for (const edge of before.edges) {
    if (
      replaced.has(edge.source) ||
      replaced.has(edge.target) ||
      canonicalJson(edge) !== canonicalJson(edges.get(edge.id) ?? null)
    ) {
      commands.push({ type: "edge.remove", edgeId: edge.id });
      removedEdges.add(edge.id);
    }
  }
  for (const nodeId of replaced) commands.push({ type: "node.remove", nodeId });
  for (const node of after.nodes) {
    const old = previous.get(node.id);
    if (!old || replaced.has(node.id)) commands.push({ type: "node.create", node: structuredClone(node) });
    else {
      if (canonicalJson(old.config) !== canonicalJson(node.config))
        commands.push({ type: "node.configure", nodeId: node.id, config: structuredClone(node.config) });
      if (canonicalJson(old.authoringMetadata ?? null) !== canonicalJson(node.authoringMetadata ?? null))
        commands.push({
          type: "node.metadata",
          nodeId: node.id,
          authoringMetadata: structuredClone(node.authoringMetadata ?? null),
        });
      if (old.x !== node.x || old.y !== node.y)
        commands.push({ type: "node.position", nodeId: node.id, x: node.x, y: node.y });
    }
  }
  const oldEdges = new Set(before.edges.map((edge) => edge.id));
  for (const edge of after.edges) {
    if (!oldEdges.has(edge.id) || removedEdges.has(edge.id))
      commands.push({
        type: "edge.connect",
        edge: {
          ...structuredClone(edge),
          sourcePort: edge.sourcePort ?? "out",
          targetPort: edge.targetPort ?? "in",
        },
      });
  }
  if (canonicalJson(before.viewport) !== canonicalJson(after.viewport))
    commands.push({ type: "page.viewport", viewport: structuredClone(after.viewport) });
  return commands;
}

/** Both the map and the specialized form create the same Placement and explicit subject edge. */
export function newNpcPlacementCommands(
  input: {
    subject: FlowPageNode;
    placementCount: number;
    label: string;
    world: string;
    position: { x: number; y?: number | null; z: number };
  } & ({ nodeId: string; edgeId: string } | { temporaryId: string; temporaryEdgeId: string }),
): PageNodeCommand[] {
  if (input.subject.nodeType !== "npc") throw new Error("A placement requires an explicit NPC subject.");
  const { subject } = input;
  const nodeId = "temporaryId" in input ? input.temporaryId : input.nodeId;
  const config = { label: input.label, world: input.world, position: structuredClone(input.position) };
  const y = Math.min(FLOW_BOOK_CANVAS_LIMITS.coordinate, subject.y + 200 * (input.placementCount + 1));
  const binding = { source: subject.id, sourcePort: "npc", target: nodeId, targetPort: "subject" };
  if ("temporaryId" in input)
    return [
      { type: "node.instantiate", temporaryId: nodeId, nodeType: "placement", config, x: subject.x, y },
      { type: "edge.instantiate", temporaryId: input.temporaryEdgeId, edge: binding },
    ];
  return [
    {
      type: "node.create",
      node: { id: nodeId, nodeType: "placement", config: { ...config, key: `placement:${nodeId}` }, x: subject.x, y },
    },
    { type: "edge.connect", edge: { id: input.edgeId, ...binding } },
  ];
}

export interface PageNodeCommandRequest {
  requestId: string;
  pageId: string;
  expectedPageRevision: number;
  expectedBookRevision: number;
  commands: PageNodeCommand[];
}

export interface PageNodeCommandResult {
  saved: true;
  requestId: string;
  pageId: string;
  pageRevision: number;
  bookRevision: number;
  changedRows: number;
  allocatedNodes?: AllocatedNodeIdentity[];
  allocatedEdges?: Array<{ temporaryId: string; edgeId: string }>;
}

/** One transaction over existing pages; all revisions are checked before applying edits. */
export interface PageNodeCommandBatchRequest {
  bookCommands?: BookCommand[];
  requestId: string;
  expectedBookRevision: number;
  pages: Array<Pick<PageNodeCommandRequest, "pageId" | "expectedPageRevision" | "commands">>;
  createPages?: Array<{ temporaryId: string; label: string; chapterId: string | null; commands: PageNodeCommand[] }>;
}

export interface PageNodeCommandBatchResult {
  saved: true;
  requestId: string;
  bookRevision: number;
  changedRows: number;
  pages: Array<{ pageId: string; pageRevision: number }>;
  createdPages?: Array<{ temporaryId: string; pageId: string }>;
  createdChapters?: Array<{ temporaryId: string; chapterId: string }>;
  deletedPages?: string[];
  allocatedNodes?: AllocatedNodeIdentity[];
  allocatedEdges?: Array<{ temporaryId: string; edgeId: string }>;
}

export interface AllocatedNodeIdentity {
  temporaryId: string;
  nodeId: string;
  keys: Array<{ field: string; key: string }>;
}

export class NodeCommandError extends Error {
  constructor(
    public readonly commandIndex: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type Fail = (index: number, code: string, message: string) => never;
type NodeTargetCommand = Extract<
  PageNodeCommand,
  { type: "node.configure" | "node.metadata" | "node.position" | "node.remove" }
>;

function connectEdge(
  result: BookPageBody,
  command: Extract<PageNodeCommand, { type: "edge.connect" }>,
  index: number,
  fail: Fail,
) {
  if (result.edges.some((edge) => edge.id === command.edge.id))
    fail(index, "edge-exists", "A connection with this id already exists.");
  if (![command.edge.source, command.edge.target].every((id) => result.nodes.some((node) => node.id === id)))
    fail(index, "node-missing", "Both nodes of the connection must exist on the page.");
  result.edges.push(structuredClone(command.edge));
}

function applyNodeTargetCommand(result: BookPageBody, command: NodeTargetCommand, index: number, fail: Fail) {
  const at = result.nodes.findIndex((node) => node.id === command.nodeId);
  if (at < 0) fail(index, "node-missing", "The node does not exist on the page.");
  const node = result.nodes[at];
  if (command.type === "node.configure") result.nodes[at] = { ...node, config: structuredClone(command.config) };
  else if (command.type === "node.metadata") {
    if (command.authoringMetadata) node.authoringMetadata = structuredClone(command.authoringMetadata);
    else delete node.authoringMetadata;
  } else if (command.type === "node.position") result.nodes[at] = { ...node, x: command.x, y: command.y };
  else {
    if (result.edges.some((edge) => edge.source === node.id || edge.target === node.id))
      fail(index, "node-connected", "Remove the connections explicitly before deleting the node.");
    result.nodes.splice(at, 1);
  }
}

/**
 * Pure command application; the caller validates the complete result before committing it.
 * Removing a connected node requires explicit edge removals earlier in the batch. No dangling
 * connection or silently cascaded deletion is produced. Neither page nor commands are mutated.
 */
export function applyPageNodeCommands(page: BookPageBody, commands: readonly PageNodeCommand[]): BookPageBody {
  const result = structuredClone(page);
  const fail: Fail = (index, code, message) => {
    throw new NodeCommandError(index, code, message);
  };
  for (const [index, command] of commands.entries()) {
    if (command.type === "node.instantiate" || command.type === "edge.instantiate") {
      fail(index, "unallocated-node", "The backend must assign the identity before applying the command.");
    } else if (command.type === "page.viewport") {
      result.viewport = structuredClone(command.viewport);
    } else if (command.type === "node.create") {
      if (result.nodes.some((node) => node.id === command.node.id))
        fail(index, "node-exists", "A node with this id already exists.");
      result.nodes.push(structuredClone(command.node));
    } else if (command.type === "edge.connect") {
      connectEdge(result, command, index, fail);
    } else if (command.type === "edge.remove") {
      const at = result.edges.findIndex((edge) => edge.id === command.edgeId);
      if (at < 0) fail(index, "edge-missing", "The connection does not exist on the page.");
      result.edges.splice(at, 1);
    } else {
      applyNodeTargetCommand(result, command, index, fail);
    }
  }
  return result;
}
