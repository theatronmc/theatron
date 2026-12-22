import {
  CONVERSATION_SCHEMA_VERSION,
  analyzeStoryCondition,
  type StoryCondition,
  CONVERSATION_ACTION_TYPES,
  isConversationText,
  normalizeConversationText,
  type ConversationActionNode,
  type ConversationDefinition,
  type ConversationEdge,
  type ConversationNode,
  type ConversationValidationIssue,
  type ConversationActionType,
  validateConversationDraft,
} from "@apeyron-engineering/shared-types";

export const CONVERSATION_EXPORT_TYPE = "theatron.conversation";
export const CONVERSATION_EXPORT_VERSION = 2;

const EXPORT_EXTENSION = ".theatron-conversation.json";

export interface ConversationExportV2 {
  type: typeof CONVERSATION_EXPORT_TYPE;
  version: typeof CONVERSATION_EXPORT_VERSION;
  exportedAt: string;
  instructions: string;
  conversation: ConversationDefinition;
}

export type ConversationImportResult =
  { ok: true; conversation: ConversationDefinition } | { ok: false; error: string; errors: ConversationImportIssue[] };

export interface ConversationImportIssue {
  code: string;
  elementType: "wrapper" | "conversation" | "node" | "edge";
  elementId?: string;
  elementKind?: string;
  field: string;
  /** English fallback for callers that do not translate by `code`. */
  message: string;
  params?: Record<string, string>;
}

const FIELD_SPECIFIC_CODES = new Set(["field-invalid", "field-required", "reference-missing"]);

/** Append the field name for issue codes whose translation depends on the field. */
export function conversationImportIssueKey(issue: Pick<ConversationImportIssue, "code" | "field">): string {
  return FIELD_SPECIFIC_CODES.has(issue.code) ? `${issue.code}.${issue.field.split(".").at(-1)}` : issue.code;
}

interface BuildOptions {
  now?: () => Date;
}

interface ImportOptions {
  createId?: () => string;
  worldPointKeys?: ReadonlySet<string>;
  spawnKeys?: ReadonlySet<string>;
}

export function buildConversationExport(
  conversation: ConversationDefinition,
  options: BuildOptions = {},
): ConversationExportV2 {
  const now = options.now ?? (() => new Date());
  return {
    type: CONVERSATION_EXPORT_TYPE,
    version: CONVERSATION_EXPORT_VERSION,
    exportedAt: now().toISOString(),
    instructions: [
      "Return only valid JSON.",
      "Keep type and version unchanged.",
      "Edit only the conversation object.",
      "Keep a guided tree: one message root, message-to-message or message-to-reply children, reply-to-message continuations, no cycles.",
      "If / Else nodes (kind condition) hold the selected shared Story condition directly; do not generate a separate predicate node. If / Else nodes have at most one true and one false branch; a missing branch ends the dialogue. Actions and conditions may continue to messages, actions or conditions. No shared execution children; predicate input links are outside the dialogue tree.",
      "Use at most four replies under one message.",
      "Use structured Conversation Text only for message nodes; reply text stays plain.",
      "Lists may be ordered or unordered, use one level only and contain at most eight items in one message.",
      "Keep message text within 2000 graphemes, 64 segments and 24 line breaks; keep reply text within 120 characters.",
    ].join(" "),
    conversation: stripEditorPositions(conversation),
  };
}

export function conversationExportFilename(title: string): string {
  const slug = title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${slug || "conversation"}${EXPORT_EXTENSION}`;
}

export function importConversationExport(
  input: unknown,
  currentConversationId: string,
  options: ImportOptions = {},
): ConversationImportResult {
  const parsed = typeof input === "string" ? parseJson(input) : ({ ok: true, value: input } as const);
  if (!parsed.ok) return parsed;
  if (!isRecord(parsed.value)) return fail("The file doesn't contain a valid Dialogue export.", "export-invalid");

  const errors: ConversationImportIssue[] = [];
  validateWrapper(parsed.value, errors);

  const conversation = parsed.value.conversation;
  if (!isRecord(conversation)) {
    errors.push(
      importIssue("conversation-invalid", "conversation", "conversation", "The file doesn't contain a valid Dialogue."),
    );
    return failFromIssues(errors);
  }
  validateConversationFields(conversation, errors);

  const imported: ConversationDefinition = {
    schemaVersion: CONVERSATION_SCHEMA_VERSION,
    id: currentConversationId,
    title: typeof conversation.title === "string" ? conversation.title : "",
    rootMessageId: typeof conversation.rootMessageId === "string" ? conversation.rootMessageId : "",
    nodes: importNodes(conversation.nodes, errors),
    edges: importEdges(conversation.edges, errors),
  };
  const validation = validateConversationDraft(imported);
  errors.push(...validation.issues.map((issue) => conversationValidationImportIssue(issue, imported)));
  errors.push(...conversationReferenceImportIssues(imported, options));
  if (errors.length > 0) return failFromIssues(errors);

  return { ok: true, conversation: regenerateIds(imported, options.createId ?? defaultId) };
}

function validateWrapper(wrapper: Record<string, unknown>, errors: ConversationImportIssue[]): void {
  rejectUnknownFields(wrapper, ["type", "version", "exportedAt", "instructions", "conversation"], "wrapper", errors);
  if (wrapper.type !== CONVERSATION_EXPORT_TYPE) {
    errors.push(importIssue("wrapper-invalid", "wrapper", "type", "The file isn't a Theatron Dialogue export."));
  }
  if (wrapper.version !== CONVERSATION_EXPORT_VERSION) {
    errors.push(importIssue("wrapper-version", "wrapper", "version", "Unsupported Dialogue export version."));
  }
  if ("exportedAt" in wrapper && typeof wrapper.exportedAt !== "string") {
    errors.push(importIssue("field-invalid", "wrapper", "exportedAt", "The export date isn't valid."));
  }
  if ("instructions" in wrapper && typeof wrapper.instructions !== "string") {
    errors.push(importIssue("field-invalid", "wrapper", "instructions", "The export instructions aren't valid."));
  }
}

function validateConversationFields(conversation: Record<string, unknown>, errors: ConversationImportIssue[]): void {
  rejectUnknownFields(
    conversation,
    ["schemaVersion", "id", "title", "rootMessageId", "nodes", "edges"],
    "conversation",
    errors,
  );
  if (conversation.schemaVersion !== CONVERSATION_SCHEMA_VERSION) {
    errors.push(importIssue("conversation-version", "conversation", "schemaVersion", "Unsupported Dialogue version."));
  }
  const requiredFields: [field: string, present: boolean, message: string][] = [
    ["title", typeof conversation.title === "string", "Dialogue title is missing."],
    ["rootMessageId", typeof conversation.rootMessageId === "string", "Dialogue root is missing."],
    ["nodes", Array.isArray(conversation.nodes), "Dialogue nodes are missing."],
    ["edges", Array.isArray(conversation.edges), "Dialogue links are missing."],
  ];
  for (const [field, present, message] of requiredFields) {
    if (!present) errors.push(importIssue("field-required", "conversation", field, message));
  }
}

type ImportElement = Pick<ConversationImportIssue, "elementId" | "elementKind">;

function allowedNodeFields(kind: unknown): readonly string[] {
  if (kind === "action") return ["id", "kind", "actionType", "config"];
  if (kind === "condition" || kind === "predicate") return ["id", "kind", "condition"];
  if (kind === "reply") return ["id", "kind", "text", "visibleWhen"];
  return ["id", "kind", "text"];
}

function isImportableNodeKind(kind: unknown): kind is ConversationNode["kind"] {
  return kind === "message" || kind === "reply" || kind === "action" || kind === "condition" || kind === "predicate";
}

function importNodes(rawNodes: unknown, errors: ConversationImportIssue[]): ConversationNode[] {
  const items: unknown[] = Array.isArray(rawNodes) ? rawNodes : [];
  const seenIds = new Set<string>();
  const nodes: ConversationNode[] = [];
  for (const item of items) {
    const node = importNode(item, seenIds, errors);
    if (node) nodes.push(node);
  }
  return nodes;
}

function importNode(
  item: unknown,
  seenIds: Set<string>,
  errors: ConversationImportIssue[],
): ConversationNode | undefined {
  if (!isRecord(item)) {
    errors.push(importIssue("node-invalid", "node", "node", "Invalid Dialogue node."));
    return undefined;
  }
  const importedId = typeof item.id === "string" ? item.id : undefined;
  const element = { elementId: importedId, elementKind: typeof item.kind === "string" ? item.kind : undefined };
  rejectUnknownFields(item, allowedNodeFields(item.kind), "node", errors, element);
  if (!importedId || seenIds.has(importedId)) {
    errors.push(importIssue("node-id-invalid", "node", "id", "Dialogue node is duplicated or has no id.", element));
    return undefined;
  }
  const kind = item.kind;
  if (!isImportableNodeKind(kind)) {
    errors.push(importIssue("node-kind-invalid", "node", "kind", "Unsupported Dialogue node type.", element));
    return undefined;
  }
  seenIds.add(importedId);
  switch (kind) {
    case "condition":
    case "predicate":
      return importConditionNode(item, importedId, kind, element, errors);
    case "action":
      return importActionNode(item, importedId, element, errors);
    case "message":
      return importMessageNode(item, importedId, element, errors);
    case "reply":
      return importReplyNode(item, importedId, element, errors);
  }
}

function importConditionNode(
  item: Record<string, unknown>,
  id: string,
  kind: "condition" | "predicate",
  element: ImportElement,
  errors: ConversationImportIssue[],
): ConversationNode | undefined {
  if (item.condition !== undefined) {
    try {
      analyzeStoryCondition(item.condition);
    } catch {
      errors.push(importIssue("condition-config-invalid", "node", "condition", "Invalid condition.", element));
      return undefined;
    }
  }
  return { id, kind, ...(item.condition !== undefined ? { condition: item.condition as StoryCondition } : {}) };
}

function importActionNode(
  item: Record<string, unknown>,
  id: string,
  element: ImportElement,
  errors: ConversationImportIssue[],
): ConversationNode | undefined {
  if (
    typeof item.actionType !== "string" ||
    !CONVERSATION_ACTION_TYPES.includes(item.actionType as ConversationActionType) ||
    !isRecord(item.config)
  ) {
    errors.push(importIssue("action-invalid", "node", "config", "Invalid Dialogue action configuration.", element));
    return undefined;
  }
  rejectUnknownActionConfig(item.actionType as ConversationActionType, item.config, id, errors);
  return { id, kind: "action", actionType: item.actionType, config: item.config } as ConversationActionNode;
}

function importMessageNode(
  item: Record<string, unknown>,
  id: string,
  element: ImportElement,
  errors: ConversationImportIssue[],
): ConversationNode | undefined {
  if (!isConversationText(item.text)) {
    errors.push(importIssue("field-required", "node", "text", "Dialogue node text is missing.", element));
    return undefined;
  }
  return { id, kind: "message", text: item.text };
}

function importReplyNode(
  item: Record<string, unknown>,
  id: string,
  element: ImportElement,
  errors: ConversationImportIssue[],
): ConversationNode | undefined {
  if (typeof item.text !== "string") {
    errors.push(importIssue("field-required", "node", "text", "Dialogue node text is missing.", element));
    return undefined;
  }
  return { id, kind: "reply", text: item.text };
}

function importEdges(rawEdges: unknown, errors: ConversationImportIssue[]): ConversationEdge[] {
  const items: unknown[] = Array.isArray(rawEdges) ? rawEdges : [];
  const seenIds = new Set<string>();
  const edges: ConversationEdge[] = [];
  for (const item of items) {
    const edge = importEdge(item, seenIds, errors);
    if (edge) edges.push(edge);
  }
  return edges;
}

function importEdge(
  item: unknown,
  seenIds: Set<string>,
  errors: ConversationImportIssue[],
): ConversationEdge | undefined {
  if (!isRecord(item)) {
    errors.push(importIssue("edge-invalid", "edge", "edge", "Invalid Dialogue link."));
    return undefined;
  }
  const importedId = typeof item.id === "string" ? item.id : undefined;
  const element = { elementId: importedId };
  rejectUnknownFields(item, ["id", "source", "target", "branch", "targetPort"], "edge", errors, element);
  if (!importedId || seenIds.has(importedId)) {
    errors.push(importIssue("edge-id-invalid", "edge", "id", "Dialogue link is duplicated or has no id.", element));
    return undefined;
  }
  if (typeof item.source !== "string" || typeof item.target !== "string") {
    errors.push(importIssue("edge-incomplete", "edge", "source/target", "Incomplete Dialogue link.", element));
    return undefined;
  }
  if (item.branch !== undefined && item.branch !== "true" && item.branch !== "false") {
    errors.push(importIssue("edge-branch-invalid", "edge", "branch", "Invalid branch.", element));
    return undefined;
  }
  seenIds.add(importedId);
  if (item.targetPort !== undefined && item.targetPort !== "condition") {
    errors.push(importIssue("edge-port-invalid", "edge", "targetPort", "Invalid input.", element));
    return undefined;
  }
  return {
    ...(item.targetPort ? { targetPort: item.targetPort } : {}),
    id: importedId,
    source: item.source,
    target: item.target,
    ...(item.branch ? { branch: item.branch } : {}),
  };
}

function regenerateIds(imported: ConversationDefinition, createId: () => string): ConversationDefinition {
  const nodeIdMap = new Map(imported.nodes.map((node) => [node.id, `${node.kind}_${createId()}`]));
  const regenerated = (id: string): string => nodeIdMap.get(id) ?? id;
  return {
    ...imported,
    rootMessageId: regenerated(imported.rootMessageId),
    nodes: imported.nodes.map((node): ConversationNode => ({ ...node, id: regenerated(node.id) })),
    edges: imported.edges.map((edge) => ({
      ...(edge.targetPort ? { targetPort: edge.targetPort } : {}),
      ...(edge.branch ? { branch: edge.branch } : {}),
      id: `edge_${createId()}`,
      source: regenerated(edge.source),
      target: regenerated(edge.target),
    })),
  };
}

function rejectUnknownFields(
  value: Record<string, unknown>,
  allowed: readonly string[],
  elementType: ConversationImportIssue["elementType"],
  errors: ConversationImportIssue[],
  element: Pick<ConversationImportIssue, "elementId" | "elementKind"> = {},
  prefix = "",
): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (allowedSet.has(key)) continue;
    errors.push(
      importIssue(
        "unknown-field",
        elementType,
        `${prefix}${key}`,
        `The field "${prefix}${key}" isn't supported.`,
        element,
        { field: `${prefix}${key}` },
      ),
    );
  }
}

function rejectUnknownActionConfig(
  actionType: ConversationActionType,
  config: Record<string, unknown>,
  nodeId: string,
  errors: ConversationImportIssue[],
): void {
  const fields: Record<ConversationActionType, readonly string[]> = {
    "action.variable-set": ["variableKey", "operation", "value"],
    "action.player-give-item": ["itemKey", "amount", "rewardPolicy"],
    "action.player-give-experience": ["mode", "amount", "rewardPolicy"],
    "action.player-teleport": ["destination"],
    "action.player-effect": ["effectKey", "amplifier", "durationSeconds", "particles"],
    "action.player-sound": ["soundKey", "volume", "pitch"],
    "action.npc-gesture": ["clipId", "audience", "mode", "durationSeconds"],
  };
  const element = { elementId: nodeId, elementKind: "action" };
  rejectUnknownFields(config, fields[actionType], "node", errors, element, "config.");

  if (
    (actionType === "action.player-give-item" || actionType === "action.player-give-experience") &&
    isRecord(config.rewardPolicy)
  ) {
    rejectUnknownFields(
      config.rewardPolicy,
      ["mode", "duration", "unit"],
      "node",
      errors,
      element,
      "config.rewardPolicy.",
    );
  }
  if (actionType === "action.player-teleport" && isRecord(config.destination)) {
    const allowed = teleportDestinationFields(config.destination.kind);
    rejectUnknownFields(config.destination, allowed, "node", errors, element, "config.destination.");
  }
}

function teleportDestinationFields(kind: unknown): string[] {
  if (kind === "world-point") return ["kind", "pointKey"];
  if (kind === "spawn") return ["kind", "spawnKey"];
  return ["kind"];
}

function validationElementType(issue: ConversationValidationIssue): ConversationImportIssue["elementType"] {
  if (issue.edgeId) return "edge";
  return issue.nodeId ? "node" : "conversation";
}

function conversationValidationImportIssue(
  issue: ConversationValidationIssue,
  conversation: ConversationDefinition,
): ConversationImportIssue {
  const node = issue.nodeId ? conversation.nodes.find((candidate) => candidate.id === issue.nodeId) : undefined;
  const field = issue.field ?? validationField(issue.code);
  return importIssue(issue.code, validationElementType(issue), field, validationMessage(issue.code, issue.message), {
    elementId: issue.edgeId ?? issue.nodeId,
    elementKind: node?.kind,
  });
}

function validationField(code: ConversationValidationIssue["code"]): string {
  if (code.includes("text")) return "text";
  if (code === "missing-root" || code === "root-not-message") return "rootMessageId";
  if (code === "missing-edge-node" || code === "invalid-edge-kind" || code === "cycle-detected") return "source/target";
  return "graph";
}

function validationMessage(code: ConversationValidationIssue["code"], fallback: string): string {
  const messages: Partial<Record<ConversationValidationIssue["code"], string>> = {
    "missing-root": "The Dialogue root doesn't exist.",
    "root-not-message": "The Dialogue root must be a Message.",
    "message-text-required": "Message text is required to publish.",
    "reply-text-required": "Reply text is required to publish.",
    "message-text-too-long": "Message text exceeds 2000 characters.",
    "message-text-too-many-line-breaks": "Message text exceeds 24 manual line breaks.",
    "reply-text-too-long": "Reply text exceeds 120 characters.",
    "missing-edge-node": "The link points to a missing node.",
    "invalid-edge-kind": "The Dialogue grammar doesn't allow this link.",
    "unreachable-node": "The node can't be reached from the root.",
    "cycle-detected": "The Dialogue contains a cycle.",
    "mixed-message-children": "A Message can't have both Replies and a linear continuation.",
    "too-many-message-children": "A Message can have only one linear continuation.",
    "too-many-replies": "A Message can have at most four Replies.",
    "too-many-reply-children": "A Reply or Action can have only one continuation.",
  };
  return messages[code] ?? fallback;
}

function conversationReferenceImportIssues(
  conversation: ConversationDefinition,
  options: ImportOptions,
): ConversationImportIssue[] {
  const errors: ConversationImportIssue[] = [];
  for (const node of conversation.nodes) {
    if (node.kind !== "action" || node.actionType !== "action.player-teleport") continue;
    const destination = node.config.destination;
    if (
      destination.kind === "world-point" &&
      options.worldPointKeys &&
      !options.worldPointKeys.has(destination.pointKey)
    ) {
      errors.push(
        importIssue(
          "reference-missing",
          "node",
          "config.destination.pointKey",
          `The point "${destination.pointKey}" doesn't exist in the current composition.`,
          { elementId: node.id, elementKind: node.kind },
          { key: destination.pointKey },
        ),
      );
    }
    if (destination.kind === "spawn" && options.spawnKeys && !options.spawnKeys.has(destination.spawnKey)) {
      errors.push(
        importIssue(
          "reference-missing",
          "node",
          "config.destination.spawnKey",
          `The spawn "${destination.spawnKey}" doesn't exist in the current composition.`,
          { elementId: node.id, elementKind: node.kind },
          { key: destination.spawnKey },
        ),
      );
    }
  }
  return errors;
}

function importIssue(
  code: string,
  elementType: ConversationImportIssue["elementType"],
  field: string,
  message: string,
  element: Pick<ConversationImportIssue, "elementId" | "elementKind"> = {},
  params?: Record<string, string>,
): ConversationImportIssue {
  return { code, elementType, field, message, ...element, ...(params ? { params } : {}) };
}

function failFromIssues(errors: ConversationImportIssue[]): ConversationImportResult {
  return {
    ok: false,
    error: errors[0]?.message ?? "Invalid Dialogue.",
    errors,
  };
}

function stripEditorPositions(conversation: ConversationDefinition): ConversationDefinition {
  return {
    schemaVersion: CONVERSATION_SCHEMA_VERSION,
    id: conversation.id,
    title: conversation.title,
    rootMessageId: conversation.rootMessageId,
    nodes: conversation.nodes.map((node): ConversationNode => {
      if (node.kind === "condition" || node.kind === "predicate")
        return { id: node.id, kind: node.kind, ...(node.condition ? { condition: node.condition } : {}) };
      if (node.kind === "action") {
        return {
          id: node.id,
          kind: node.kind,
          actionType: node.actionType,
          config: node.config,
        } as ConversationActionNode;
      }
      if (node.kind === "message") return { id: node.id, kind: node.kind, text: normalizeConversationText(node.text) };
      return { id: node.id, kind: node.kind, text: node.text };
    }),
    edges: conversation.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      ...(edge.targetPort ? { targetPort: edge.targetPort } : {}),
      ...(edge.branch ? { branch: edge.branch } : {}),
    })),
  };
}

function parseJson(
  value: string,
): { ok: true; value: unknown } | { ok: false; error: string; errors: ConversationImportIssue[] } {
  try {
    return { ok: true, value: JSON.parse(value) as unknown };
  } catch {
    return fail("Invalid Dialogue JSON.");
  }
}

function fail(error: string, code = "invalid-json"): { ok: false; error: string; errors: ConversationImportIssue[] } {
  return { ok: false, error, errors: [importIssue(code, "wrapper", "file", error)] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function defaultId(): string {
  const { crypto } = globalThis;
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID().replace(/-/g, "_");
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
