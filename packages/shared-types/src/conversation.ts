import { scopedFlowNodeConfigIssues, type ConversationActionConfigByType, type ConversationActionType } from "./flow";
import { canonicalJson } from "./runtime-snapshot";
import type { StyledTextDecoration, StyledTextDecorations, StyledTextPaint } from "./permission-styled-text";
import { analyzeStoryCondition, type StoryCondition } from "./story";
import { storyTextKeys, storyTextTokens } from "./story-text";

export const CONVERSATION_SCHEMA_VERSION = 2;
export const CONVERSATION_MAX_REPLIES_PER_MESSAGE = 4;
export const CONVERSATION_MAX_MESSAGE_TEXT_LENGTH = 2000;
export const CONVERSATION_MAX_REPLY_TEXT_LENGTH = 120;
export const CONVERSATION_MAX_TEXT_SEGMENTS = 64;
export const CONVERSATION_MAX_LINE_BREAKS = 24;
export const CONVERSATION_MAX_LIST_ITEMS = 8;
/** The closed Conversation Placeholder vocabulary (ADR-0110). Same `{name}` syntax as Flow text. */
export const CONVERSATION_PLACEHOLDERS = ["player", "npc"] as const;
export type ConversationPlaceholder = (typeof CONVERSATION_PLACEHOLDERS)[number];
const PLACEHOLDER_TOKEN = /\{([^{}]+)\}/g;

export type ConversationTextDecoration = StyledTextDecoration;
export type ConversationTextDecorations = StyledTextDecorations;
export type ConversationTextPaint = StyledTextPaint;
export type ConversationTextInlineSegment =
  | {
      kind: "text";
      text: string;
      decorations?: ConversationTextDecorations;
      paint?: ConversationTextPaint;
    }
  | { kind: "lineBreak" };
export interface ConversationTextListItem {
  segments: ConversationTextInlineSegment[];
}
export type ConversationTextSegment =
  | ConversationTextInlineSegment
  | {
      kind: "list";
      listType: "ordered" | "unordered";
      items: ConversationTextListItem[];
    };

export interface ConversationText {
  segments: ConversationTextSegment[];
}

export type ConversationNodeKind = "message" | "reply" | "action" | "condition" | "predicate";

interface ConversationNodeBase {
  id: string;
  kind: ConversationNodeKind;
  /** Editor-only React Flow canvas position, excluded from the World content hash. */
  pos?: { x: number; y: number };
}

export interface ConversationMessageNode extends ConversationNodeBase {
  kind: "message";
  text: ConversationText;
}

export interface ConversationReplyNode extends ConversationNodeBase {
  kind: "reply";
  text: string;
}

export type ConversationTextNode = ConversationMessageNode | ConversationReplyNode;

export type ConversationActionNode = {
  [ActionType in ConversationActionType]: ConversationNodeBase & {
    kind: "action";
    actionType: ActionType;
    config: ConversationActionConfigByType[ActionType];
  };
}[ConversationActionType];

export interface ConversationConditionNode extends ConversationNodeBase {
  kind: "condition";
  condition?: StoryCondition;
}

/** Pure authoring predicate; compilation folds it into its connected gate. */
export interface ConversationPredicateNode extends ConversationNodeBase {
  kind: "predicate";
  condition?: StoryCondition;
}

export function conversationGateCondition(
  conversation: ConversationDefinition,
  gate: ConversationConditionNode,
): StoryCondition | undefined {
  const inputs = conversation.edges.filter((edge) => edge.target === gate.id && edge.targetPort === "condition");
  if (!inputs.length) return gate.condition;
  const source = conversation.nodes.find((node) => node.id === inputs[0]?.source);
  return inputs.length === 1 && source?.kind === "predicate" ? source.condition : undefined;
}

export type ConversationBranch = "true" | "false";
export type ConversationNode =
  ConversationTextNode | ConversationActionNode | ConversationConditionNode | ConversationPredicateNode;

export interface ConversationEdge {
  targetPort?: "condition";
  /** Required only on edges leaving a Condition. An absent branch ends progression. */
  branch?: ConversationBranch;
  id: string;
  source: string;
  target: string;
}

export interface ConversationDefinition {
  schemaVersion: typeof CONVERSATION_SCHEMA_VERSION;
  id: string;
  title: string;
  rootMessageId: string;
  nodes: ConversationNode[];
  edges: ConversationEdge[];
}

export type ConversationValidationIssueCode =
  | "schema-version-invalid"
  | "missing-root"
  | "root-not-message"
  | "message-text-required"
  | "message-list-item-required"
  | "message-text-too-long"
  | "message-text-not-normalized"
  | "message-text-invalid"
  | "message-text-too-many-segments"
  | "message-text-too-many-line-breaks"
  | "message-text-too-many-list-items"
  | "message-paint-invalid"
  | "reply-text-required"
  | "reply-text-too-long"
  | "placeholder-unknown"
  | "placeholder-split"
  | "condition-invalid"
  | "condition-branch-invalid"
  | "duplicate-node"
  | "multiple-parents"
  | "node-field-invalid"
  | "action-config-invalid"
  | "missing-edge-node"
  | "invalid-edge-kind"
  | "unreachable-node"
  | "cycle-detected"
  | "mixed-message-children"
  | "too-many-message-children"
  | "too-many-replies"
  | "too-many-reply-children";

export interface ConversationValidationIssue {
  code: ConversationValidationIssueCode;
  message: string;
  nodeId?: string;
  edgeId?: string;
  field?: string;
}

export interface ConversationValidationResult {
  ok: boolean;
  issues: ConversationValidationIssue[];
}

const DECORATIONS: readonly ConversationTextDecoration[] = ["bold", "italic", "underline", "strikethrough"];
const RGB_COLOR = /^#[0-9A-F]{6}$/;
const PORTABLE_LINE_BREAK = /\r\n|[\n\v\f\r\u0085\u2028\u2029]/;
const DEFAULT_TEXT_COLOR = "#FFFFFF";

export function plainConversationText(value: string): ConversationText {
  return normalizeConversationText({
    segments: value.length === 0 ? [] : [{ kind: "text", text: value }],
  });
}

export function conversationTextPlainText(value: ConversationText): string {
  let plain = "";
  value.segments.forEach((segment, index) => {
    const previous = value.segments[index - 1];
    if (segment.kind === "list" && previous && previous.kind !== "lineBreak") plain += "\n";
    plain +=
      segment.kind === "list"
        ? segment.items.map((item) => inlinePlainText(item.segments)).join("\n")
        : segment.kind === "lineBreak"
          ? "\n"
          : segment.text;
    const next = value.segments[index + 1];
    if (segment.kind === "list" && next && next.kind !== "lineBreak") plain += "\n";
  });
  return plain;
}

function inlinePlainText(segments: ConversationTextInlineSegment[]): string {
  return segments.map((segment) => (segment.kind === "lineBreak" ? "\n" : segment.text)).join("");
}

export function conversationGraphemeCount(value: string): number {
  const Segmenter = Intl.Segmenter;
  if (Segmenter) return Array.from(new Segmenter(undefined, { granularity: "grapheme" }).segment(value)).length;
  return Array.from(value).length;
}

export function isConversationText(value: unknown): value is ConversationText {
  if (!isRecord(value) || !hasOnlyKeys(value, ["segments"]) || !Array.isArray(value.segments)) return false;
  return value.segments.every((segment) => {
    if (isConversationTextInlineSegment(segment)) return true;
    return (
      isRecord(segment) &&
      segment.kind === "list" &&
      hasOnlyKeys(segment, ["kind", "listType", "items"]) &&
      ["ordered", "unordered"].includes(String(segment.listType)) &&
      Array.isArray(segment.items) &&
      segment.items.every(
        (item) =>
          isRecord(item) &&
          hasOnlyKeys(item, ["segments"]) &&
          Array.isArray(item.segments) &&
          item.segments.every(isConversationTextInlineSegment),
      )
    );
  });
}

function isConversationTextInlineSegment(value: unknown): value is ConversationTextInlineSegment {
  if (!isRecord(value) || typeof value.kind !== "string") return false;
  if (value.kind === "lineBreak") return hasOnlyKeys(value, ["kind"]);
  if (
    value.kind !== "text" ||
    typeof value.text !== "string" ||
    !hasOnlyKeys(value, ["kind", "text", "decorations", "paint"])
  )
    return false;
  if (value.decorations !== undefined) {
    if (!isRecord(value.decorations) || !hasOnlyKeys(value.decorations, DECORATIONS)) return false;
    if (Object.values(value.decorations).some((enabled) => enabled !== true)) return false;
  }
  if (value.paint === undefined) return true;
  if (!isRecord(value.paint) || typeof value.paint.kind !== "string") return false;
  if (value.paint.kind === "rainbow") return hasOnlyKeys(value.paint, ["kind"]);
  return (
    value.paint.kind === "solid" && hasOnlyKeys(value.paint, ["kind", "color"]) && typeof value.paint.color === "string"
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const allowed = new Set(keys);
  return Object.keys(value).every((key) => allowed.has(key));
}

export function normalizeConversationText(value: ConversationText): ConversationText {
  const segments: ConversationTextSegment[] = [];
  for (const segment of value.segments) {
    if (segment.kind === "list") {
      const normalized = {
        kind: "list" as const,
        listType: segment.listType,
        items: segment.items.map((item) => ({ segments: normalizeInlineSegments(item.segments) })),
      };
      const previous = segments.at(-1);
      if (previous?.kind === "list" && previous.listType === normalized.listType) {
        previous.items.push(...normalized.items);
      } else {
        segments.push(normalized);
      }
      continue;
    }
    const normalized = normalizeInlineSegments([segment]);
    for (const item of normalized) appendInlineSegment(segments, item);
  }
  return { segments };
}

function normalizeInlineSegments(value: ConversationTextInlineSegment[]): ConversationTextInlineSegment[] {
  const segments: ConversationTextInlineSegment[] = [];
  for (const segment of value) {
    if (segment.kind === "lineBreak") {
      segments.push({ kind: "lineBreak" });
      continue;
    }
    const decorations: ConversationTextDecorations = {};
    for (const decoration of DECORATIONS) {
      if (segment.decorations?.[decoration] === true) decorations[decoration] = true;
    }
    const paint = normalizePaint(segment.paint);
    const normalizedDecorations = Object.keys(decorations).length > 0 ? decorations : undefined;
    const parts = segment.text.split(PORTABLE_LINE_BREAK);
    parts.forEach((part, index) => {
      appendInlineSegment(segments, {
        kind: "text",
        text: part,
        ...(normalizedDecorations ? { decorations: normalizedDecorations } : {}),
        ...(paint ? { paint } : {}),
      });
      if (index < parts.length - 1) segments.push({ kind: "lineBreak" });
    });
  }
  return segments;
}

function appendInlineSegment(
  segments: ConversationTextSegment[] | ConversationTextInlineSegment[],
  segment: ConversationTextInlineSegment,
): void {
  if (segment.kind === "text" && segment.text.length === 0) return;
  const previous = segments.at(-1);
  if (
    segment.kind === "text" &&
    previous?.kind === "text" &&
    JSON.stringify(previous.decorations) === JSON.stringify(segment.decorations) &&
    JSON.stringify(previous.paint) === JSON.stringify(segment.paint)
  ) {
    previous.text += segment.text;
  } else {
    segments.push(segment);
  }
}

function normalizePaint(paint: ConversationTextPaint | undefined): ConversationTextPaint | undefined {
  if (!paint) return undefined;
  if (paint.kind === "rainbow") return { kind: "rainbow" };
  if (paint.kind === "solid") {
    const color = paint.color.toUpperCase();
    return color === DEFAULT_TEXT_COLOR ? undefined : { kind: "solid", color };
  }
  return undefined;
}

export function createEmptyConversation(id: string, title: string): ConversationDefinition {
  const rootMessageId = `message_${portableSuffix(id) || "root"}`;
  return {
    schemaVersion: CONVERSATION_SCHEMA_VERSION,
    id,
    title,
    rootMessageId,
    nodes: [{ id: rootMessageId, kind: "message", text: plainConversationText(""), pos: { x: 0, y: 0 } }],
    edges: [],
  };
}

let fallbackSeedCounter = 0;

/** A unique seed where `randomUUID` is missing (an insecure browser context still has `getRandomValues`). */
function fallbackSeed(): string {
  fallbackSeedCounter += 1;
  const random = globalThis.crypto?.getRandomValues?.(new Uint32Array(2));
  return `${Date.now()}-${random ? random.join("-") : fallbackSeedCounter}`;
}

export function createConversationId(seed: string = globalThis.crypto?.randomUUID?.() ?? fallbackSeed()): string {
  return `conversation_${portableSuffix(seed) || "new"}`;
}

function portableSuffix(value: string): string {
  return trimUnderscores(value.toLowerCase().replace(/[^a-z0-9_]+/g, "_"));
}

function trimUnderscores(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === "_") start++;
  while (end > start && value[end - 1] === "_") end--;
  return value.slice(start, end);
}

function nodeMap(conversation: ConversationDefinition): Map<string, ConversationNode> {
  return new Map(conversation.nodes.map((node) => [node.id, node]));
}

function outgoingEdges(conversation: ConversationDefinition): Map<string, ConversationEdge[]> {
  const outgoing = new Map<string, ConversationEdge[]>();
  for (const edge of conversation.edges) {
    if (edge.targetPort === "condition") continue;
    const list = outgoing.get(edge.source) ?? [];
    list.push(edge);
    outgoing.set(edge.source, list);
  }
  return outgoing;
}

function reachableNodeIds(conversation: ConversationDefinition): Set<string> {
  const nodes = nodeMap(conversation);
  const reachable = new Set<string>();
  if (!nodes.has(conversation.rootMessageId)) return reachable;
  const outgoing = outgoingEdges(conversation);
  const queue = [conversation.rootMessageId];
  reachable.add(conversation.rootMessageId);
  while (queue.length > 0) {
    const source = queue.shift()!;
    for (const edge of outgoing.get(source) ?? []) {
      if (reachable.has(edge.target) || !nodes.has(edge.target)) continue;
      reachable.add(edge.target);
      queue.push(edge.target);
    }
  }
  for (const edge of conversation.edges) {
    if (edge.targetPort === "condition" && reachable.has(edge.target)) reachable.add(edge.source);
  }
  return reachable;
}

function issue(
  input: Omit<ConversationValidationIssue, "message"> & { message?: string },
): ConversationValidationIssue {
  const messages: Partial<Record<ConversationValidationIssueCode, string>> = {
    "condition-invalid": "Choose a valid condition for If / Else.",
    "condition-branch-invalid": "If / Else allows at most one True and one False continuation.",
    "multiple-parents": "Every dialogue node must belong to a single branch.",
    "duplicate-node": "The dialogue contains duplicate node ids.",
  };
  return { message: input.message ?? messages[input.code] ?? input.code, ...input };
}

export function validateConversationDraft(conversation: ConversationDefinition): ConversationValidationResult {
  const issues: ConversationValidationIssue[] = [];
  if ((conversation as { schemaVersion: unknown }).schemaVersion !== CONVERSATION_SCHEMA_VERSION) {
    issues.push(issue({ code: "schema-version-invalid", field: "schemaVersion" }));
  }
  const nodes = nodeMap(conversation);
  const outgoing = outgoingEdges(conversation);
  if (nodes.size !== conversation.nodes.length) issues.push(issue({ code: "duplicate-node" }));
  const root = nodes.get(conversation.rootMessageId);
  if (!root) issues.push(issue({ code: "missing-root", nodeId: conversation.rootMessageId }));
  else if (root.kind !== "message") issues.push(issue({ code: "root-not-message", nodeId: root.id }));

  for (const edge of conversation.edges) issues.push(...draftEdgeIssues(conversation, nodes, outgoing, edge));
  const reachable = reachableNodeIds(conversation);
  for (const node of conversation.nodes) issues.push(...draftNodeShapeIssues(conversation, reachable, node));
  for (const node of conversation.nodes) issues.push(...draftChildrenIssues(nodes, outgoing, node));
  issues.push(
    ...conversationCycles(conversation, nodes, outgoing).map((edge) =>
      issue({ code: "cycle-detected", edgeId: edge.id }),
    ),
  );
  return { ok: issues.length === 0, issues };
}

function draftEdgeIssues(
  conversation: ConversationDefinition,
  nodes: Map<string, ConversationNode>,
  outgoing: Map<string, ConversationEdge[]>,
  edge: ConversationEdge,
): ConversationValidationIssue[] {
  const source = nodes.get(edge.source);
  const target = nodes.get(edge.target);
  if (!source || !target) return [issue({ code: "missing-edge-node", edgeId: edge.id })];
  if (edge.targetPort !== undefined) {
    return conditionPortEdgeIsInvalid(conversation, edge, source, target)
      ? [issue({ code: "invalid-edge-kind", edgeId: edge.id })]
      : [];
  }
  const issues: ConversationValidationIssue[] = [];
  if (
    source.kind === "condition"
      ? !["true", "false"].includes(edge.branch ?? "") ||
        (outgoing.get(source.id) ?? []).filter((item) => item.branch === edge.branch).length > 1
      : edge.branch !== undefined
  ) {
    issues.push(issue({ code: "condition-branch-invalid", edgeId: edge.id, nodeId: source.id }));
  }
  if (!canConnectConversationNodes(source.kind, target.kind)) {
    issues.push(issue({ code: "invalid-edge-kind", edgeId: edge.id }));
  }
  return issues;
}

function conditionPortEdgeIsInvalid(
  conversation: ConversationDefinition,
  edge: ConversationEdge,
  source: ConversationNode,
  target: ConversationNode,
): boolean {
  return (
    edge.targetPort !== "condition" ||
    source.kind !== "predicate" ||
    target.kind !== "condition" ||
    edge.branch !== undefined ||
    conversation.edges.filter((item) => item.target === target.id && item.targetPort === "condition").length > 1
  );
}

function allowedNodeFields(node: ConversationNode): Set<string> {
  if (node.kind === "condition" || node.kind === "predicate") return new Set(["id", "kind", "condition", "pos"]);
  if (node.kind === "message") return new Set(["id", "kind", "text", "pos"]);
  // Legacy field is accepted but never evaluated or compiled.
  if (node.kind === "reply") return new Set(["id", "kind", "text", "visibleWhen", "pos"]);
  return new Set(["id", "kind", "actionType", "config", "pos"]);
}

function draftNodeShapeIssues(
  conversation: ConversationDefinition,
  reachable: Set<string>,
  node: ConversationNode,
): ConversationValidationIssue[] {
  const issues: ConversationValidationIssue[] = [];
  const parents = conversation.edges.filter((edge) => edge.target === node.id && edge.targetPort !== "condition");
  if (parents.length > (node.id === conversation.rootMessageId ? 0 : 1)) {
    issues.push(issue({ code: "multiple-parents", nodeId: node.id }));
  }
  if ((node.kind === "condition" || node.kind === "predicate") && node.condition !== undefined) {
    try {
      analyzeStoryCondition(node.condition);
    } catch {
      issues.push(issue({ code: "condition-invalid", nodeId: node.id, field: "condition" }));
    }
  }
  const allowedFields = allowedNodeFields(node);
  const unknownField = Object.keys(node).find((field) => !allowedFields.has(field));
  if (unknownField) issues.push(issue({ code: "node-field-invalid", nodeId: node.id, field: unknownField }));
  if (!reachable.has(node.id)) {
    issues.push(issue({ code: "unreachable-node", nodeId: node.id }));
  }
  return issues;
}

function draftChildrenIssues(
  nodes: Map<string, ConversationNode>,
  outgoing: Map<string, ConversationEdge[]>,
  node: ConversationNode,
): ConversationValidationIssue[] {
  const children = (outgoing.get(node.id) ?? [])
    .map((edge) => ({ edge, node: nodes.get(edge.target) }))
    .filter((child): child is { edge: ConversationEdge; node: ConversationNode } => !!child.node);
  if (node.kind !== "message") {
    return children.length > (node.kind === "condition" ? 2 : 1)
      ? [issue({ code: "too-many-reply-children", nodeId: node.id })]
      : [];
  }
  const issues = [...conversationTextIssues(node.text, node.id)];
  const linearChildren = children.filter((child) => child.node.kind !== "reply");
  const replyChildren = children.filter((child) => child.node.kind === "reply");
  if (linearChildren.length > 0 && replyChildren.length > 0) {
    issues.push(issue({ code: "mixed-message-children", nodeId: node.id }));
  }
  if (linearChildren.length > 1) {
    issues.push(issue({ code: "too-many-message-children", nodeId: node.id }));
  }
  if (replyChildren.length > CONVERSATION_MAX_REPLIES_PER_MESSAGE) {
    issues.push(issue({ code: "too-many-replies", nodeId: node.id }));
  }
  return issues;
}

export function validateConversationForPublish(conversation: ConversationDefinition): ConversationValidationResult {
  const issues = [...validateConversationDraft(conversation).issues];
  const reachable = reachableNodeIds(conversation);
  for (const node of conversation.nodes) {
    if (!reachable.has(node.id)) {
      issues.push(issue({ code: "unreachable-node", nodeId: node.id }));
      continue;
    }
    if (
      node.kind === "message" &&
      isConversationText(node.text) &&
      conversationTextPlainText(node.text).trim().length === 0
    ) {
      issues.push(issue({ code: "message-text-required", nodeId: node.id }));
    }
    if (
      node.kind === "message" &&
      isConversationText(node.text) &&
      node.text.segments.some(
        (segment) =>
          segment.kind === "list" && segment.items.some((item) => inlinePlainText(item.segments).trim().length === 0),
      )
    ) {
      issues.push(issue({ code: "message-list-item-required", nodeId: node.id }));
    }
    if (node.kind === "reply" && node.text.trim().length === 0) {
      issues.push(issue({ code: "reply-text-required", nodeId: node.id }));
    }
    if (node.kind === "reply" && node.text.length > CONVERSATION_MAX_REPLY_TEXT_LENGTH) {
      issues.push(issue({ code: "reply-text-too-long", nodeId: node.id }));
    }
    if (node.kind === "reply" || (node.kind === "message" && isConversationText(node.text))) {
      issues.push(...conversationPlaceholderIssues(node));
    }
    if (
      (node.kind === "condition" && conversationGateCondition(conversation, node) === undefined) ||
      (node.kind === "predicate" && node.condition === undefined)
    ) {
      issues.push(
        issue({
          code: "condition-invalid",
          nodeId: node.id,
          field: "condition",
          message: "Connect a configured Condition to the If / Else Input.",
        }),
      );
    }
    if (node.kind === "action") {
      const configIssues = scopedFlowNodeConfigIssues({
        id: node.id,
        nodeType: node.actionType,
        config: node.config,
        x: 0,
        y: 0,
      });
      for (const configIssue of configIssues) {
        issues.push(
          issue({
            code: "action-config-invalid",
            nodeId: node.id,
            field: configIssue.path,
            message: configIssue.message,
          }),
        );
      }
    }
  }
  return { ok: issues.length === 0, issues };
}

function conversationTextIssues(text: unknown, nodeId: string): ConversationValidationIssue[] {
  const issues: ConversationValidationIssue[] = [];
  if (!isConversationText(text)) {
    return [issue({ code: "message-text-invalid", nodeId, field: "text" })];
  }
  const normalized = normalizeConversationText(text);
  if (canonicalJson(normalized) !== canonicalJson(text)) {
    issues.push(issue({ code: "message-text-not-normalized", nodeId, field: "text" }));
  }
  if (
    conversationGraphemeCount(conversationTextPlainText(normalized).replaceAll("\n", "")) >
    CONVERSATION_MAX_MESSAGE_TEXT_LENGTH
  ) {
    issues.push(issue({ code: "message-text-too-long", nodeId, field: "text" }));
  }
  if (conversationTextSegmentCount(normalized) > CONVERSATION_MAX_TEXT_SEGMENTS) {
    issues.push(issue({ code: "message-text-too-many-segments", nodeId, field: "text.segments" }));
  }
  if (conversationTextLineBreakCount(normalized) > CONVERSATION_MAX_LINE_BREAKS) {
    issues.push(issue({ code: "message-text-too-many-line-breaks", nodeId, field: "text.segments" }));
  }
  if (
    normalized.segments.reduce((count, segment) => count + (segment.kind === "list" ? segment.items.length : 0), 0) >
    CONVERSATION_MAX_LIST_ITEMS
  ) {
    issues.push(issue({ code: "message-text-too-many-list-items", nodeId, field: "text.segments" }));
  }
  conversationTextRuns(normalized).forEach(({ segment, field }) => {
    if (segment.paint?.kind === "solid" && !RGB_COLOR.test(segment.paint.color)) {
      issues.push(issue({ code: "message-paint-invalid", nodeId, field: `${field}.paint.color` }));
    }
  });
  return issues;
}

function conversationTextRuns(text: ConversationText): Array<{
  segment: Extract<ConversationTextInlineSegment, { kind: "text" }>;
  field: string;
}> {
  const runs: Array<{ segment: Extract<ConversationTextInlineSegment, { kind: "text" }>; field: string }> = [];
  text.segments.forEach((segment, index) => {
    if (segment.kind === "text") runs.push({ segment, field: `text.segments.${index}` });
    if (segment.kind !== "list") return;
    segment.items.forEach((item, itemIndex) =>
      item.segments.forEach((inline, inlineIndex) => {
        if (inline.kind === "text") {
          runs.push({ segment: inline, field: `text.segments.${index}.items.${itemIndex}.segments.${inlineIndex}` });
        }
      }),
    );
  });
  return runs;
}

function conversationTextSegmentCount(text: ConversationText): number {
  return text.segments.reduce(
    (count, segment) =>
      count +
      (segment.kind === "list"
        ? 1 + segment.items.reduce((itemCount, item) => itemCount + item.segments.length, 0)
        : 1),
    0,
  );
}

function conversationTextLineBreakCount(text: ConversationText): number {
  return text.segments.reduce((count, segment, index) => {
    if (segment.kind === "lineBreak") return count + 1;
    if (segment.kind !== "list") return count;
    const previous = text.segments[index - 1];
    const next = text.segments[index + 1];
    const blockBoundaries =
      (previous && previous.kind !== "lineBreak" ? 1 : 0) + (next && next.kind !== "lineBreak" ? 1 : 0);
    return (
      count +
      blockBoundaries +
      Math.max(0, segment.items.length - 1) +
      segment.items.reduce(
        (itemCount, item) => itemCount + item.segments.filter((inline) => inline.kind === "lineBreak").length,
        0,
      )
    );
  }, 0);
}

function conversationCycles(
  conversation: ConversationDefinition,
  nodes: Map<string, ConversationNode>,
  outgoing: Map<string, ConversationEdge[]>,
): ConversationEdge[] {
  if (!nodes.has(conversation.rootMessageId)) return [];
  const cycles: ConversationEdge[] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();

  function visit(nodeId: string): void {
    if (visited.has(nodeId)) return;
    visiting.add(nodeId);
    for (const edge of outgoing.get(nodeId) ?? []) {
      if (!nodes.has(edge.target)) continue;
      if (visiting.has(edge.target)) {
        cycles.push(edge);
        continue;
      }
      visit(edge.target);
    }
    visiting.delete(nodeId);
    visited.add(nodeId);
  }

  visit(conversation.rootMessageId);
  return cycles;
}

export function compileConversation(conversation: ConversationDefinition): ConversationDefinition {
  const reachable = reachableNodeIds(conversation);
  return {
    ...conversation,
    nodes: conversation.nodes
      .filter((node) => reachable.has(node.id) && node.kind !== "predicate")
      .map((node) => {
        if (node.kind === "reply") return { id: node.id, kind: node.kind, text: node.text };
        const compiled =
          node.kind === "condition"
            ? { ...node, condition: conversationGateCondition(conversation, node) }
            : { ...node };
        delete compiled.pos;
        if (compiled.kind === "message") compiled.text = normalizeConversationText(compiled.text);
        return compiled;
      }),
    edges: conversation.edges.filter(
      (edge) => edge.targetPort !== "condition" && reachable.has(edge.source) && reachable.has(edge.target),
    ),
  };
}

export function canConnectConversationNodes(source: ConversationNodeKind, target: ConversationNodeKind): boolean {
  if (source === "predicate" || target === "predicate") return false;
  if (source === "message") return true;
  if (source === "reply") return target === "message" || target === "action" || target === "condition";
  return target === "message" || target === "action" || target === "condition";
}

/** Project previously saved inline gates as explicit condition inputs without losing their predicate. */
export function withConversationConditionInputs(conversation: ConversationDefinition): ConversationDefinition {
  const nodes = [...conversation.nodes];
  const edges = [...conversation.edges];
  for (const [index, node] of nodes.entries()) {
    if (
      node.kind !== "condition" ||
      node.condition === undefined ||
      edges.some((edge) => edge.target === node.id && edge.targetPort === "condition")
    )
      continue;
    let id = `${node.id}_predicate`;
    while (nodes.some((item) => item.id === id)) id += "_";
    let edgeId = `${id}_input`;
    while (edges.some((edge) => edge.id === edgeId)) edgeId += "_";
    nodes.push({ id, kind: "predicate", condition: node.condition });
    const gate = { ...node };
    delete gate.condition;
    nodes[index] = gate;
    edges.push({ id: edgeId, source: id, target: node.id, targetPort: "condition" });
  }
  return nodes.length === conversation.nodes.length ? conversation : { ...conversation, nodes, edges };
}

/**
 * Runtime Conversation Text (resource schema v4): authored text with every Conversation
 * Placeholder compiled into a typed value segment that keeps the surrounding formatting.
 */
export type ConversationRuntimeTextInlineSegment =
  | ConversationTextInlineSegment
  | {
      kind: "value";
      value: ConversationPlaceholder;
      decorations?: ConversationTextDecorations;
      paint?: ConversationTextPaint;
    }
  | {
      /** A Story Variable or External Value, resolved for the conversing player (ADR-0137). */
      kind: "variable" | "external";
      key: string;
      decorations?: ConversationTextDecorations;
      paint?: ConversationTextPaint;
    };
export type ConversationRuntimeTextSegment =
  | ConversationRuntimeTextInlineSegment
  | {
      kind: "list";
      listType: "ordered" | "unordered";
      items: Array<{ segments: ConversationRuntimeTextInlineSegment[] }>;
    };
export interface ConversationRuntimeText {
  segments: ConversationRuntimeTextSegment[];
}
export type ConversationRuntimeReplyPart =
  | { kind: "text"; text: string }
  | { kind: "value"; value: ConversationPlaceholder }
  | { kind: "variable" | "external"; key: string };

export function isConversationPlaceholder(name: string): name is ConversationPlaceholder {
  return (CONVERSATION_PLACEHOLDERS as readonly string[]).includes(name);
}

/** A `{variable:<key>}` / `{external:<key>}` token a Message or Reply may print (ADR-0137). */
function storyToken(name: string): { kind: "variable" | "external"; key: string } | undefined {
  const [token] = storyTextTokens(`{${name}}`);
  return token &&
    token.kind !== "context" &&
    storyTextKeys(token.raw)[token.kind === "variable" ? "variableKeys" : "externalKeys"].length
    ? { kind: token.kind, key: token.name }
    : undefined;
}

/** The Variable and External keys a compiled Conversation prints, for diagnostics and capabilities. */
export function conversationStoryTextKeys(nodes: readonly ConversationNode[]): {
  variableKeys: string[];
  externalKeys: string[];
} {
  const variableKeys = new Set<string>(),
    externalKeys = new Set<string>();
  const texts = nodes.flatMap((node) =>
    node.kind === "reply"
      ? [node.text]
      : node.kind === "message"
        ? normalizeConversationText(node.text).segments.flatMap((segment) =>
            segment.kind === "list"
              ? segment.items.flatMap((item) =>
                  item.segments.map((inline) => (inline.kind === "text" ? inline.text : "")),
                )
              : [segment.kind === "text" ? segment.text : ""],
          )
        : [],
  );
  for (const text of texts) {
    const keys = storyTextKeys(text);
    keys.variableKeys.forEach((key) => variableKeys.add(key));
    keys.externalKeys.forEach((key) => externalKeys.add(key));
  }
  return { variableKeys: [...variableKeys], externalKeys: [...externalKeys] };
}

/**
 * Placeholder issues for one Message or Reply. Publish validation reports them; draft validation
 * does not, so a half-typed token never blocks a Working Draft save.
 */
export function conversationPlaceholderIssues(node: ConversationTextNode): ConversationValidationIssue[] {
  if (node.kind === "reply") {
    return placeholderTokens(node.text)
      .filter((token) => !isConversationPlaceholder(token.name) && !storyToken(token.name))
      .map((token) => placeholderIssue("placeholder-unknown", node.id, "text", token.name));
  }
  const issues: ConversationValidationIssue[] = [];
  for (const group of placeholderGroups(normalizeConversationText(node.text))) {
    const starts: number[] = [];
    let joined = "";
    for (const part of group) {
      starts.push(joined.length);
      joined += part.text;
    }
    const partAt = (offset: number) => starts.findLastIndex((start) => start <= offset);
    for (const token of placeholderTokens(joined)) {
      const first = partAt(token.start);
      const part = group[first];
      if (!part) continue;
      const { field } = part;
      if (first !== partAt(token.end - 1)) {
        issues.push(placeholderIssue("placeholder-split", node.id, field, token.name));
      } else if (!isConversationPlaceholder(token.name) && !storyToken(token.name)) {
        issues.push(placeholderIssue("placeholder-unknown", node.id, field, token.name));
      }
    }
  }
  return issues;
}

/** Compiles validated authored Message text into runtime text; an unknown token is a bug and throws. */
export function compileConversationText(text: ConversationText): ConversationRuntimeText {
  return {
    segments: normalizeConversationText(text).segments.flatMap((segment): ConversationRuntimeTextSegment[] =>
      segment.kind === "list"
        ? [
            {
              kind: "list",
              listType: segment.listType,
              items: segment.items.map((item) => ({ segments: item.segments.flatMap(compileInlineSegment) })),
            },
          ]
        : compileInlineSegment(segment),
    ),
  };
}

/** Compiles validated Reply text into ordered text and value parts. */
export function compileConversationReplyText(text: string): ConversationRuntimeReplyPart[] {
  const parts: ConversationRuntimeReplyPart[] = [];
  let offset = 0;
  for (const token of placeholderTokens(text)) {
    const story = storyToken(token.name);
    if (!story && !isConversationPlaceholder(token.name))
      throw new Error(`Unknown Conversation Placeholder: ${token.name}`);
    if (token.start > offset) parts.push({ kind: "text", text: text.slice(offset, token.start) });
    parts.push(story ?? { kind: "value", value: token.name as ConversationPlaceholder });
    offset = token.end;
  }
  if (offset < text.length) parts.push({ kind: "text", text: text.slice(offset) });
  return parts;
}

function compileInlineSegment(segment: ConversationTextInlineSegment): ConversationRuntimeTextInlineSegment[] {
  if (segment.kind === "lineBreak") return [segment];
  const style = {
    ...(segment.decorations ? { decorations: segment.decorations } : {}),
    ...(segment.paint ? { paint: segment.paint } : {}),
  };
  return compileConversationReplyText(segment.text).map((part) => ({ ...part, ...style }));
}

function placeholderTokens(text: string): Array<{ name: string; start: number; end: number }> {
  return [...text.matchAll(PLACEHOLDER_TOKEN)].map((match) => ({
    name: match[1] ?? "",
    start: match.index,
    end: match.index + match[0].length,
  }));
}

/**
 * Inline prose a token could span: the top-level inline segments between lists, and each list
 * item. A line break stays inside its group, so a token broken across lines reads as split.
 */
function placeholderGroups(text: ConversationText): Array<Array<{ text: string; field: string }>> {
  const groups: Array<Array<{ text: string; field: string }>> = [];
  let current: Array<{ text: string; field: string }> = [];
  const inline = (segment: ConversationTextInlineSegment, field: string) => ({
    text: segment.kind === "text" ? segment.text : "\n",
    field,
  });
  text.segments.forEach((segment, index) => {
    if (segment.kind !== "list") {
      current.push(inline(segment, `text.segments.${index}`));
      return;
    }
    groups.push(current);
    current = [];
    segment.items.forEach((item, itemIndex) =>
      groups.push(
        item.segments.map((itemSegment, inlineIndex) =>
          inline(itemSegment, `text.segments.${index}.items.${itemIndex}.segments.${inlineIndex}`),
        ),
      ),
    );
  });
  groups.push(current);
  return groups.filter((group) => group.length > 0);
}

function placeholderIssue(
  code: "placeholder-unknown" | "placeholder-split",
  nodeId: string,
  field: string,
  name: string,
): ConversationValidationIssue {
  return issue({
    code,
    nodeId,
    field,
    message:
      code === "placeholder-unknown"
        ? `The placeholder {${name}} does not exist in dialogues: use {player}, {npc} or a value copied from the Variables.`
        : `The placeholder {${name}} is broken by formatting or a line break: apply the same style to the whole placeholder.`,
  });
}
