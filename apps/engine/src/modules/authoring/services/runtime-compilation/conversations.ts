import { extensionDigest } from "@apeyron-engineering/shared-types/extensions";
import { createHash } from "node:crypto";
import { compileConversationActionGraph, type ConversationActionProgram } from "./conversation-action-graphs.ts";
import type { StoryVariableBody } from "@apeyron-engineering/shared-types";
import {
  analyzeStoryCondition,
  storyConditionTypeIssue,
  compileConversation,
  compileConversationReplyText,
  compileConversationText,
  conversationStoryTextKeys,
  CONVERSATION_STORY_TEXT_RUNTIME_CAPABILITY,
  storyTextIssues,
  CONTENT_KIND,
  normalizeScopedFlow,
  validateConversationForPublish,
  type AuthoringResourceDiagnostic,
  type ConversationDefinition,
  type PublishCaptureCandidate,
  type RuntimeResource,
} from "@apeyron-engineering/shared-types";
import { RuntimeCompilationError } from "engine/modules/authoring/services/runtime-kind-compiler.registry.ts";
import { storyMutationDiagnostic } from "./story.ts";
import {
  placementFlowScope,
  readScopedFlow,
  withoutScopedFlow,
  compileReachableScopedFlow,
} from "./scoped-flow-model.ts";
import { npcPageFlowSite } from "./npc-interactions.ts";

export function conversationResources(candidate: PublishCaptureCandidate): RuntimeResource[] {
  const compiled = compileConversationResources(candidate);
  const captured = new Set(
    candidate.contributedResources
      ?.filter((resource) => resource.kind === "theatron:flow.graph")
      .map((resource) => resource.key),
  );
  if (compiled.programs.some((program) => !captured.has(program.key)))
    throw new RuntimeCompilationError([
      {
        code: "compile.conversation-programs-missing",
        path: "conversations",
        message: "Dialogue actions need qualified extension programs in the publication.",
      },
    ]);
  return compiled.resources;
}

/** One semantic reader shared by publication and extension reference discovery. */
export function authoredConversations(
  components: ReadonlyArray<{ key: string; body: Record<string, unknown> }>,
): Map<string, ConversationDefinition> {
  const conversationComponent = components.find((component) => component.key === "server:conversations");
  const normalized = components
    .filter((component) => component.key.startsWith("conversation:"))
    .map((component) => component.body.conversation)
    .filter(isConversationDefinition);
  return new Map(
    [...readConversations(conversationComponent?.body), ...normalized].map((conversation) => [
      conversation.id,
      conversation,
    ]),
  );
}

export function compileConversationResources(candidate: PublishCaptureCandidate): {
  resources: RuntimeResource[];
  programs: ConversationActionProgram[];
} {
  const conversations = authoredConversations(candidate.composition.components);
  const referenced = referencedConversationRefs(candidate);
  const missing = referenced.find((ref) => !conversations.has(ref.conversationId));
  if (missing) {
    throw new RuntimeCompilationError([
      {
        code: "compile.conversation-reference-missing",
        path: missing.path,
        message: `The Flow references the missing dialogue "${missing.conversationId}".`,
        details: { conversationId: missing.conversationId },
      },
    ]);
  }

  const out: RuntimeResource[] = [];
  const programs: ConversationActionProgram[] = [];
  const variables = new Map(
    candidate.composition.components
      .filter((component) => component.kind === CONTENT_KIND.VARIABLE)
      .map((component) => [component.key, component.body as unknown as StoryVariableBody]),
  );
  const conversationIds = [...new Set(referenced.map((ref) => ref.conversationId))].sort((a, b) => a.localeCompare(b));
  for (const conversationId of conversationIds) {
    out.push(compileConversationResource(candidate, conversations.get(conversationId)!, variables, programs));
  }
  return { resources: out, programs };
}

function compileConversationResource(
  candidate: PublishCaptureCandidate,
  conversation: ConversationDefinition,
  variables: Map<string, StoryVariableBody>,
  programs: ConversationActionProgram[],
): RuntimeResource {
  const validation = validateConversationForPublish(conversation);
  if (!validation.ok) {
    throw new RuntimeCompilationError(
      validation.issues.map((issue) => ({
        code: `compile.conversation.${issue.code}`,
        path: `components.server:conversations.${conversation.id}.${issue.nodeId ?? "conversation"}`,
        message: `The dialogue "${conversation.title}" cannot be published: ${issue.message}.`,
        details: { conversationId: conversation.id, issue },
      })),
    );
  }
  const referenceDiagnostics = conversationActionReferenceDiagnostics(candidate, conversation);
  referenceDiagnostics.push(...conversationStoryReferenceDiagnostics(candidate, compileConversation(conversation)));
  if (referenceDiagnostics.length > 0) throw new RuntimeCompilationError(referenceDiagnostics);
  const compiled = compileConversation(conversation);
  const printed = conversationStoryTextKeys(compiled.nodes);
  const printsStory = printed.variableKeys.length + printed.externalKeys.length > 0;
  const firstProgram = programs.length;
  const runtimeNodes = compileRuntimeNodes(compiled.nodes, conversation, variables, programs);
  // Content-addressed program keys prevent a newly published tree from calling an older
  // action configuration while independent module participants finalize or compensate.
  const programKeys = new Map<string, string>();
  for (const program of programs.slice(firstProgram)) {
    const key = `module:conversation/${createHash("sha256").update(conversation.id).digest("hex")}/${extensionDigest(program.graph)}`;
    programKeys.set(program.key, key);
    program.key = key;
  }
  for (const node of runtimeNodes) if (node.kind === "action") node.program.key = programKeys.get(node.program.key)!;
  return {
    key: conversation.id,
    kind: "conversation",
    // v4: Message and Reply text carry typed Conversation Placeholder segments (ADR-0110).
    schemaVersion: 4,
    body: { ...compiled, schemaVersion: 4, nodes: runtimeNodes },
    ...(conversation.nodes.some((node) => node.kind === "action") ||
    conversation.nodes.some((node) => node.kind === "condition") ||
    printsStory
      ? { requiredCapabilities: conversationRequiredCapabilities(conversation, printsStory) }
      : {}),
    labels: { it: conversation.title },
  };
}

function conversationRequiredCapabilities(conversation: ConversationDefinition, printsStory: boolean): string[] {
  const hasCondition = conversation.nodes.some((node) => node.kind === "condition");
  return [
    ...(printsStory ? [CONVERSATION_STORY_TEXT_RUNTIME_CAPABILITY, "story-state"] : []),
    ...(hasCondition ? ["conversation:branching-v1"] : []),
    ...(conversation.nodes.some((node) => node.kind === "action") ? ["flow"] : []),
    ...(hasCondition && !printsStory ? ["story-state"] : []),
    // A Conversation Gesture plays on the speaker NPC through the Gesture module (ADR-0111).
    ...(conversation.nodes.some((node) => node.kind === "action" && node.actionType === "action.npc-gesture")
      ? ["npc", "gesture"]
      : []),
  ];
}

function compileRuntimeNodes(
  nodes: ReturnType<typeof compileConversation>["nodes"],
  conversation: ConversationDefinition,
  variables: Map<string, StoryVariableBody>,
  programs: ConversationActionProgram[],
) {
  let current: ConversationActionProgram | undefined;
  let chunk = 0;
  return nodes.map((node) => {
    if (node.kind === "message") return { ...node, text: compileConversationText(node.text) };
    if (node.kind === "reply") return { ...node, text: compileConversationReplyText(node.text) };
    if (node.kind !== "action") return node;
    const action = compileConversationActionGraph(node, variables);
    if (!current || current.graph.nodes.length + action.graph.nodes.length > 256) {
      current = {
        key: `module:conversation/${createHash("sha256").update(conversation.id).digest("hex")}/${chunk++}`,
        label: conversation.title,
        graph: { protocol: 1, scope: "player", nodes: [], edges: [] },
      };
      programs.push(current);
    }
    const suffix = createHash("sha256").update(node.id).digest("hex").slice(0, 24);
    const id = (local: string) => `${local}${suffix}`;
    current.graph.nodes.push(...action.graph.nodes.map((entry) => ({ ...entry, id: id(entry.id) })));
    current.graph.edges.push(
      ...action.graph.edges.map((edge) => ({
        from: { ...edge.from, node: id(edge.from.node) },
        to: { ...edge.to, node: id(edge.to.node) },
      })),
    );
    return {
      id: node.id,
      kind: "action",
      program: { key: current.key, root: id("called") },
      ...(action.rewardPolicy
        ? {
            rewardPolicy: {
              mode: action.rewardPolicy.mode,
              ...(action.rewardPolicy.mode === "cooldown-per-player"
                ? { cooldownSeconds: action.rewardPolicy.durationSeconds }
                : {}),
            },
          }
        : {}),
    };
  });
}

function conversationStoryReferenceDiagnostics(
  candidate: PublishCaptureCandidate,
  conversation: ConversationDefinition,
): AuthoringResourceDiagnostic[] {
  const variables = new Set(
    candidate.composition.components
      .filter((component) => component.kind === CONTENT_KIND.VARIABLE)
      .map((component) => component.key),
  );
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  const externalValues = new Set(
    candidate.composition.components
      .filter((component) => component.kind === CONTENT_KIND.EXTERNAL_VALUE)
      .map((component) => component.key),
  );
  const variableBodies = new Map(
    candidate.composition.components
      .filter((component) => component.kind === CONTENT_KIND.VARIABLE)
      .map((component) => [component.key, component.body]),
  );
  const externalBodies = new Map(
    candidate.composition.components
      .filter((component) => component.kind === CONTENT_KIND.EXTERNAL_VALUE)
      .map((component) => [component.key, component.body]),
  );
  for (const node of conversation.nodes) {
    // ADR-0137: a line prints only existing, non-boolean Story values.
    const printed = conversationStoryTextKeys([node]);
    const text = [
      ...printed.variableKeys.map((key) => `{variable:${key}}`),
      ...printed.externalKeys.map((key) => `{external:${key}}`),
    ].join("");
    for (const issue of storyTextIssues(text, [], { variables: variableBodies, externals: externalBodies }))
      diagnostics.push({
        code: `compile.conversation.${issue.code}`,
        path: `components.server:conversations.${conversation.id}.${node.id}.text`,
        message: issue.message,
        details: { conversationId: conversation.id, nodeId: node.id, field: "text", token: issue.token },
      });
    if (node.kind !== "condition") continue;
    for (const [field, condition] of [["condition", node.condition] as const]) {
      if (!condition) continue;
      try {
        const analysis = analyzeStoryCondition(condition);
        const typeIssue = storyConditionTypeIssue(condition, variableBodies, externalBodies);
        if (typeIssue)
          diagnostics.push({
            code: "compile.conversation.condition-type",
            path: `components.server:conversations.${conversation.id}.${node.id}.${field}`,
            message: typeIssue,
          });
        for (const key of analysis.references)
          if (!variables.has(key))
            diagnostics.push({
              code: "compile.conversation.variable-missing",
              path: `components.server:conversations.${conversation.id}.${node.id}.${field}`,
              message: `The node references the missing variable "${key}".`,
              details: { conversationId: conversation.id, nodeId: node.id, field, variableKey: key },
            });
        for (const key of analysis.externalReferences)
          if (!externalValues.has(key))
            diagnostics.push({
              code: "compile.conversation.external-value-missing",
              path: `components.server:conversations.${conversation.id}.${node.id}.${field}`,
              message: `The node references the missing External Value "${key}".`,
              details: { conversationId: conversation.id, nodeId: node.id, field, externalKey: key },
            });
      } catch {
        /* shared publication validation reports structure */
      }
    }
  }
  return diagnostics;
}

function conversationActionReferenceDiagnostics(
  candidate: PublishCaptureCandidate,
  conversation: ConversationDefinition,
): AuthoringResourceDiagnostic[] {
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  for (const node of conversation.nodes) {
    if (node.kind !== "action") continue;
    if (node.actionType === "action.variable-set") {
      const diagnostic = storyMutationDiagnostic(
        candidate,
        node.config,
        `components.server:conversations.${conversation.id}.${node.id}`,
        "compile.conversation.mutation-invalid",
      );
      if (diagnostic) diagnostics.push(diagnostic);
      continue;
    }
    if (node.actionType !== "action.player-teleport") continue;
    const destination = node.config.destination;
    if (destination.kind !== "world-point" && destination.kind !== "spawn") continue;
    const field = destination.kind === "world-point" ? "pointKey" : "spawnKey";
    const key = destination.kind === "world-point" ? destination.pointKey : destination.spawnKey;
    const markerKind = destination.kind === "world-point" ? "poi" : "spawn";
    const exists = candidate.composition.placements.some(
      (placement) => placement.kind === "world-point" && placement.key === key && placement.body.kind === markerKind,
    );
    if (exists) continue;
    diagnostics.push({
      code: "compile.conversation.reference-missing",
      path: `components.server:conversations.${conversation.id}.${node.id}.destination.${field}`,
      message: `The dialogue target "${key}" does not exist or does not have the required type.`,
      details: {
        conversationId: conversation.id,
        nodeId: node.id,
        actionType: node.actionType,
        destinationKind: destination.kind,
        key,
      },
    });
  }
  return diagnostics;
}

function readConversations(body: Record<string, unknown> | undefined): ConversationDefinition[] {
  const raw = body?.conversations;
  if (!Array.isArray(raw)) return [];
  return raw.filter(isConversationDefinition);
}

function isConversationDefinition(value: unknown): value is ConversationDefinition {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.title === "string" &&
    typeof candidate.rootMessageId === "string" &&
    Array.isArray(candidate.nodes) &&
    Array.isArray(candidate.edges)
  );
}

interface ConversationReference {
  conversationId: string;
  path: string;
}

/** The Conversations something that ships opens: only these compile, and only these are gated. */
export function referencedConversationRefs(candidate: PublishCaptureCandidate): ConversationReference[] {
  const referenced: ConversationReference[] = [];
  for (const component of candidate.composition.components) {
    if (component.key === "server:global-flow") continue;
    collectConversationIds(component.body, referenced, `components.${component.key}`);
  }
  for (const placement of candidate.composition.placements) {
    const scope = placementFlowScope(placement);
    const authoredFlow = readScopedFlow(placement.body.flow);
    if (!authoredFlow) {
      collectConversationIds(withoutScopedFlow(placement.body), referenced, `placements.${placement.key}`);
      continue;
    }
    if (!scope) continue;
    const flow = normalizeScopedFlow(scope, authoredFlow);
    for (const node of compileReachableScopedFlow(flow).nodes) {
      collectConversationIds(
        node,
        referenced,
        `placements.${scope ?? placement.kind}.${placement.key}.flow.${node.id}`,
      );
    }
  }
  // What NPC pages open, once per page.
  for (const page of candidate.npcPrograms.programs) {
    const site = npcPageFlowSite(page);
    for (const node of compileReachableScopedFlow(normalizeScopedFlow("npc-page", page.flow)).nodes)
      collectConversationIds(node, referenced, site.nodePath(node.id));
  }
  return referenced;
}

function collectConversationIds(value: unknown, referenced: ConversationReference[], path: string): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectConversationIds(item, referenced, `${path}.${index}`));
    return;
  }
  if (!value || typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  if (record.kind === "theatron:conversation" && typeof record.key === "string")
    referenced.push({ conversationId: record.key, path });
  if (record.type === "conversation" && typeof record.conversationId === "string" && record.conversationId) {
    referenced.push({ conversationId: record.conversationId, path });
  }
  if (record.nodeType === "action.conversation") {
    const config = record.config;
    if (
      !config ||
      typeof config !== "object" ||
      typeof (config as Record<string, unknown>).conversationId !== "string" ||
      !(config as Record<string, unknown>).conversationId
    ) {
      throw new RuntimeCompilationError([
        {
          code: "compile.conversation-reference-missing-id",
          path,
          message: 'An "Open dialogue" Flow node does not reference any dialogue.',
          details: {
            nodeId: typeof record.id === "string" ? record.id : undefined,
          },
        },
      ]);
    }
    referenced.push({
      conversationId: (config as Record<string, unknown>).conversationId as string,
      path,
    });
  }
  for (const [key, child] of Object.entries(record)) collectConversationIds(child, referenced, `${path}.${key}`);
}
