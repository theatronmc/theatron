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
    .replace(/^-+|-+$/g, "");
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
  rejectUnknownFields(
    parsed.value,
    ["type", "version", "exportedAt", "instructions", "conversation"],
    "wrapper",
    errors,
  );
  if (parsed.value.type !== CONVERSATION_EXPORT_TYPE) {
    errors.push(importIssue("wrapper-invalid", "wrapper", "type", "The file isn't a Theatron Dialogue export."));
  }
  if (parsed.value.version !== CONVERSATION_EXPORT_VERSION) {
    errors.push(importIssue("wrapper-version", "wrapper", "version", "Unsupported Dialogue export version."));
  }
  if ("exportedAt" in parsed.value && typeof parsed.value.exportedAt !== "string") {
    errors.push(importIssue("field-invalid", "wrapper", "exportedAt", "The export date isn't valid."));
  }
  if ("instructions" in parsed.value && typeof parsed.value.instructions !== "string") {
    errors.push(importIssue("field-invalid", "wrapper", "instructions", "The export instructions aren't valid."));
  }

  const conversation = parsed.value.conversation;
  if (!isRecord(conversation)) {
    errors.push(
      importIssue("conversation-invalid", "conversation", "conversation", "The file doesn't contain a valid Dialogue."),
    );
    return failFromIssues(errors);
  }
  rejectUnknownFields(
    conversation,
    ["schemaVersion", "id", "title", "rootMessageId", "nodes", "edges"],
    "conversation",
    errors,
  );
  if (conversation.schemaVersion !== CONVERSATION_SCHEMA_VERSION) {
    errors.push(importIssue("conversation-version", "conversation", "schemaVersion", "Unsupported Dialogue version."));
  }
  if (typeof conversation.title !== "string") {
    errors.push(importIssue("field-required", "conversation", "title", "Dialogue title is missing."));
  }
  if (typeof conversation.rootMessageId !== "string") {
    errors.push(importIssue("field-required", "conversation", "rootMessageId", "Dialogue root is missing."));
  }
  if (!Array.isArray(conversation.nodes)) {
    errors.push(importIssue("field-required", "conversation", "nodes", "Dialogue nodes are missing."));
  }
  if (!Array.isArray(conversation.edges)) {
    errors.push(importIssue("field-required", "conversation", "edges", "Dialogue links are missing."));
  }
  const importedNodes = Array.isArray(conversation.nodes) ? conversation.nodes : [];
  const importedEdges = Array.isArray(conversation.edges) ? conversation.edges : [];

  const importedNodeIds = new Set<string>();
  const nodes: ConversationNode[] = [];

  for (const item of importedNodes) {
    if (!isRecord(item)) {
      errors.push(importIssue("node-invalid", "node", "node", "Invalid Dialogue node."));
      continue;
    }
    const importedId = typeof item.id === "string" ? item.id : undefined;
    const element = { elementId: importedId, elementKind: typeof item.kind === "string" ? item.kind : undefined };
    const allowedNodeFields =
      item.kind === "action"
        ? ["id", "kind", "actionType", "config"]
        : item.kind === "condition" || item.kind === "predicate"
          ? ["id", "kind", "condition"]
          : item.kind === "reply"
            ? ["id", "kind", "text", "visibleWhen"]
            : ["id", "kind", "text"];
    rejectUnknownFields(item, allowedNodeFields, "node", errors, element);
    if (!importedId || importedNodeIds.has(importedId)) {
      errors.push(importIssue("node-id-invalid", "node", "id", "Dialogue node is duplicated or has no id.", element));
      continue;
    }
    if (
      item.kind !== "message" &&
      item.kind !== "reply" &&
      item.kind !== "action" &&
      item.kind !== "condition" &&
      item.kind !== "predicate"
    ) {
      errors.push(importIssue("node-kind-invalid", "node", "kind", "Unsupported Dialogue node type.", element));
      continue;
    }
    importedNodeIds.add(importedId);
    if (item.kind === "condition" || item.kind === "predicate") {
      if (item.condition !== undefined) {
        try {
          analyzeStoryCondition(item.condition);
        } catch {
          errors.push(importIssue("condition-config-invalid", "node", "condition", "Invalid condition.", element));
          continue;
        }
      }
      nodes.push({
        id: importedId,
        kind: item.kind,
        ...(item.condition !== undefined ? { condition: item.condition as StoryCondition } : {}),
      });
    } else if (item.kind === "action") {
      if (
        typeof item.actionType !== "string" ||
        !CONVERSATION_ACTION_TYPES.includes(item.actionType as ConversationActionType) ||
        !isRecord(item.config)
      ) {
        errors.push(importIssue("action-invalid", "node", "config", "Invalid Dialogue action configuration.", element));
        continue;
      }
      rejectUnknownActionConfig(item.actionType as ConversationActionType, item.config, importedId, errors);
      nodes.push({
        id: importedId,
        kind: "action",
        actionType: item.actionType,
        config: item.config,
      } as ConversationActionNode);
    } else if (item.kind === "message") {
      if (!isConversationText(item.text)) {
        errors.push(importIssue("field-required", "node", "text", "Dialogue node text is missing.", element));
        continue;
      }
      nodes.push({ id: importedId, kind: "message", text: item.text });
    } else {
      if (typeof item.text !== "string") {
        errors.push(importIssue("field-required", "node", "text", "Dialogue node text is missing.", element));
        continue;
      }
      nodes.push({ id: importedId, kind: "reply", text: item.text });
    }
  }

  const importedEdgeIds = new Set<string>();
  const edges: ConversationEdge[] = [];
  for (const item of importedEdges) {
    if (!isRecord(item)) {
      errors.push(importIssue("edge-invalid", "edge", "edge", "Invalid Dialogue link."));
      continue;
    }
    const importedId = typeof item.id === "string" ? item.id : undefined;
    const element = { elementId: importedId };
    rejectUnknownFields(item, ["id", "source", "target", "branch", "targetPort"], "edge", errors, element);
    if (!importedId || importedEdgeIds.has(importedId)) {
      errors.push(importIssue("edge-id-invalid", "edge", "id", "Dialogue link is duplicated or has no id.", element));
      continue;
    }
    if (typeof item.source !== "string" || typeof item.target !== "string") {
      errors.push(importIssue("edge-incomplete", "edge", "source/target", "Incomplete Dialogue link.", element));
      continue;
    }
    if (item.branch !== undefined && item.branch !== "true" && item.branch !== "false") {
      errors.push(importIssue("edge-branch-invalid", "edge", "branch", "Invalid branch.", element));
      continue;
    }
    importedEdgeIds.add(importedId);
    if (item.targetPort !== undefined && item.targetPort !== "condition") {
      errors.push(importIssue("edge-port-invalid", "edge", "targetPort", "Invalid input.", element));
      continue;
    }
    edges.push({
      ...(item.targetPort ? { targetPort: item.targetPort } : {}),
      id: importedId,
      source: item.source,
      target: item.target,
      ...(item.branch ? { branch: item.branch } : {}),
    });
  }

  const imported: ConversationDefinition = {
    schemaVersion: CONVERSATION_SCHEMA_VERSION,
    id: currentConversationId,
    title: typeof conversation.title === "string" ? conversation.title : "",
    rootMessageId: typeof conversation.rootMessageId === "string" ? conversation.rootMessageId : "",
    nodes,
    edges,
  };
  const validation = validateConversationDraft(imported);
  errors.push(...validation.issues.map((issue) => conversationValidationImportIssue(issue, imported)));
  errors.push(...conversationReferenceImportIssues(imported, options));
  if (errors.length > 0) return failFromIssues(errors);

  const createId = options.createId ?? defaultId;
  const nodeIdMap = new Map(nodes.map((node) => [node.id, `${node.kind}_${createId()}`]));
  const normalized: ConversationDefinition = {
    ...imported,
    rootMessageId: nodeIdMap.get(imported.rootMessageId)!,
    nodes: imported.nodes.map((node): ConversationNode =>
      node.kind === "action"
        ? ({ ...node, id: nodeIdMap.get(node.id)! } as ConversationActionNode)
        : { ...node, id: nodeIdMap.get(node.id)! },
    ),
    edges: imported.edges.map((edge) => ({
      ...(edge.targetPort ? { targetPort: edge.targetPort } : {}),
      ...(edge.branch ? { branch: edge.branch } : {}),
      id: `edge_${createId()}`,
      source: nodeIdMap.get(edge.source)!,
      target: nodeIdMap.get(edge.target)!,
    })),
  };
  return { ok: true, conversation: normalized };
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
    const allowed =
      config.destination.kind === "world-point"
        ? ["kind", "pointKey"]
        : config.destination.kind === "spawn"
          ? ["kind", "spawnKey"]
          : ["kind"];
    rejectUnknownFields(config.destination, allowed, "node", errors, element, "config.destination.");
  }
}

function conversationValidationImportIssue(
  issue: ConversationValidationIssue,
  conversation: ConversationDefinition,
): ConversationImportIssue {
  const node = issue.nodeId ? conversation.nodes.find((candidate) => candidate.id === issue.nodeId) : undefined;
  const field = issue.field ?? validationField(issue.code);
  return importIssue(
    issue.code,
    issue.edgeId ? "edge" : issue.nodeId ? "node" : "conversation",
    field,
    validationMessage(issue.code, issue.message),
    {
      elementId: issue.edgeId ?? issue.nodeId,
      elementKind: node?.kind,
    },
  );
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
  return globalThis.crypto?.randomUUID?.().replace(/-/g, "_") ?? Math.random().toString(36).slice(2, 10);
}
