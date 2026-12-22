import {
  analyzeStoryCondition,
  storyConditionTypeIssue,
  storyMutationValueDiagnostic,
  CONTENT_KIND,
  QUEST_ONE_SHOT_COMPLETION_RUNTIME_CAPABILITY,
  type AuthoringResourceDiagnostic,
  type PublishCaptureCandidate,
  type RuntimeResource,
  STORY_TEXT_CONTEXT,
  storyTextIssues,
} from "@apeyron-engineering/shared-types";
import { RuntimeCompilationError } from "engine/modules/authoring/services/runtime-kind-compiler.registry.ts";
import { asRecord } from "./resources.ts";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

export function validateVariableEvolutionReferences(candidate: PublishCaptureCandidate): void {
  const variables = new Map(
    candidate.composition.components
      .filter((component) => component.kind === CONTENT_KIND.VARIABLE)
      .map((component) => [component.key, component]),
  );
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  for (const [key, variable] of variables) {
    const body = variable.body;
    const evolution = asRecord(body.evolution);
    if (evolution.mode !== "rename" && evolution.mode !== "migrate" && evolution.mode !== "retain") continue;
    const fromKey = evolution.fromKey;
    const source = typeof fromKey === "string" ? variables.get(fromKey) : undefined;
    if (fromKey === key || (evolution.mode === "retain" && !source)) {
      diagnostics.push({
        code: "compile.variable.evolution-source-missing",
        path: `variables.${key}.evolution.fromKey`,
        message: `The variable references a missing or identical evolution source "${String(fromKey)}".`,
        details: { variableKey: key, fromKey },
      });
      continue;
    }
    if (
      source &&
      (evolution.mode === "rename" || evolution.mode === "migrate") &&
      (body.type !== source.body.type || body.scope !== source.body.scope)
    ) {
      diagnostics.push({
        code: "compile.variable.migration-incompatible",
        path: `variables.${key}.evolution`,
        message: `Migrating from "${fromKey}" requires the same type and scope.`,
        details: { variableKey: key, fromKey },
      });
    }
  }
  if (diagnostics.length > 0) throw new RuntimeCompilationError(diagnostics);
}

export function withStoryIdentity(
  resources: RuntimeResource[],
  storyNamespace: string | undefined,
  variableKey: string,
): RuntimeResource[] {
  if (!storyNamespace) {
    throw new RuntimeCompilationError([
      {
        code: "compile.story-namespace-missing",
        path: "composition.storyNamespace",
        message: "The Composition has no valid Story State namespace.",
      },
    ]);
  }
  return resources.map((resource) => ({
    ...resource,
    body: { ...resource.body, variableKey, storyNamespace },
  }));
}

export function withQuestIdentity(
  resources: RuntimeResource[],
  storyNamespace: string | undefined,
  questKey: string,
): RuntimeResource[] {
  if (!storyNamespace)
    throw new RuntimeCompilationError([
      {
        code: "compile.story-namespace-missing",
        path: "composition.storyNamespace",
        message: "The Composition has no valid Story State namespace.",
      },
    ]);
  return resources.map((resource) => {
    const body = resource.body;
    if (Array.isArray(body.rewards))
      throw new RuntimeCompilationError([
        {
          code: "compile.quest.legacy-rewards",
          path: `quests.${questKey}.rewards`,
          message: "Quest rewards must belong to the completion Flow plan.",
          details: { questKey },
        },
      ]);
    const objectives = Array.isArray(body.objectives) ? body.objectives.map(asRecord) : [];
    const capabilities = new Set(resource.requiredCapabilities ?? []);
    capabilities.add(QUEST_ONE_SHOT_COMPLETION_RUNTIME_CAPABILITY);
    if (objectives.some((objective) => objective.type === "interact-npc")) {
      capabilities.add("flow");
      capabilities.add("npc");
    }
    if (
      objectives.some(
        (objective) => objective.type === "reach-location" && asRecord(objective.target).kind === "region",
      )
    )
      capabilities.add("regions");
    if (
      objectives.some((objective) => objective.type === "reach-location" && asRecord(objective.target).kind === "poi")
    )
      capabilities.add("world");
    return {
      ...resource,
      body: { ...resource.body, storyNamespace, questKey },
      requiredCapabilities: [...capabilities].sort(compareCodeUnits),
    };
  });
}

function requiredObjectiveFields(type: unknown): string[] {
  if (type === "condition") return ["completedWhen"];
  if (type === "kill-entity") return ["entityType", "target", "progressVariableKey"];
  if (type === "interact-npc") return ["npcKey", "completionVariableKey"];
  return ["target", "completionVariableKey"];
}

function operandDefinition(
  operand: Record<string, unknown>,
  variableByKey: ReadonlyMap<string, Record<string, unknown>>,
  externalByKey: ReadonlyMap<string, Record<string, unknown>>,
): Record<string, unknown> | undefined {
  if (operand.kind === "variable") return variableByKey.get(String(operand.variableKey));
  return operand.kind === "external" ? externalByKey.get(String(operand.externalKey)) : undefined;
}

function objectiveProgressKey(objective: Record<string, unknown>): unknown {
  if (objective.type === "kill-entity") return objective.progressVariableKey;
  if (objective.type === "interact-npc" || objective.type === "reach-location") return objective.completionVariableKey;
  return null;
}

function referenceMatchesKind(
  objectiveType: unknown,
  targetKind: unknown,
  actualKind: string | undefined,
  actualBodyKind: unknown,
): boolean {
  if (objectiveType === "interact-npc") return actualKind === CONTENT_KIND.NPC;
  if (targetKind === "region") return actualKind === CONTENT_KIND.REGION;
  return targetKind === "poi" && actualKind === "world-point" && actualBodyKind === "poi";
}

export function objectiveRequiredFieldIssues(
  objective: Record<string, unknown>,
): Array<{ code: string; field: string; message: string }> {
  const issues: Array<{ code: string; field: string; message: string }> = [];
  for (const field of ["name", "display"] as const)
    if (typeof objective[field] !== "string" || !String(objective[field]).trim())
      issues.push({
        code: `compile.quest.objective-${field}-required`,
        field,
        message: `${field === "name" ? "The name" : "The Objective Display"} is required.`,
      });
  const requiredByType = requiredObjectiveFields(objective.type);
  for (const field of requiredByType)
    if (objective[field] === undefined || objective[field] === "")
      issues.push({
        code: "compile.quest.objective-field-required",
        field,
        message: `The Objective field "${field}" is required.`,
      });
  return issues;
}

type QuestComponent = PublishCaptureCandidate["composition"]["components"][number];
type QuestPlan = NonNullable<NonNullable<PublishCaptureCandidate["flowBook"]>["completionPlans"]>[number];

interface QuestValidationContext {
  diagnostics: AuthoringResourceDiagnostic[];
  variables: Set<string>;
  variableByKey: Map<string, Record<string, unknown>>;
  externalValues: Set<string>;
  externalByKey: Map<string, Record<string, unknown>>;
  semanticPlacements: Map<string, QuestPlacement>;
}

type QuestPlacement = PublishCaptureCandidate["composition"]["placements"][number];

export function validateQuestReferences(candidate: PublishCaptureCandidate): void {
  const variableComponents = candidate.composition.components.filter(
    (component) => component.kind === CONTENT_KIND.VARIABLE,
  );
  const context: QuestValidationContext = {
    diagnostics: [],
    variables: new Set(variableComponents.map((component) => component.key)),
    variableByKey: new Map(variableComponents.map((component) => [component.key, component.body])),
    externalValues: new Set(
      candidate.composition.components
        .filter((component) => component.kind === CONTENT_KIND.EXTERNAL_VALUE)
        .map((component) => component.key),
    ),
    externalByKey: new Map(
      candidate.composition.components
        .filter((component) => component.kind === CONTENT_KIND.EXTERNAL_VALUE)
        .map((component) => [component.key, component.body]),
    ),
    semanticPlacements: new Map(candidate.composition.placements.map((placement) => [placement.key, placement])),
  };
  const questAliases = new Set<string>();
  const completionPlans = new Map((candidate.flowBook?.completionPlans ?? []).map((plan) => [plan.planId, plan]));
  for (const quest of candidate.composition.components.filter((component) => component.kind === CONTENT_KIND.QUEST)) {
    validateQuest(context, quest, completionPlans, questAliases);
  }
  if (context.diagnostics.length) throw new RuntimeCompilationError(context.diagnostics);
}

function validateQuest(
  context: QuestValidationContext,
  quest: QuestComponent,
  completionPlans: Map<string, QuestPlan>,
  questAliases: Set<string>,
): void {
  const body = quest.body;
  const planRef = asRecord(body.completionPlan);
  const plan = typeof planRef.planId === "string" ? completionPlans.get(planRef.planId) : undefined;
  validateQuestHeader(context, quest, plan, questAliases);
  const conditions: Array<{ path: string; value: unknown }> = [
    { path: "activation", value: body.activation },
    { path: "completion", value: body.completion },
  ];
  questStoryText(context, quest, "title", body.title, "quest-title");
  questStoryText(context, quest, "completionDisplay", body.completionDisplay, "quest-title");
  const objectives = Array.isArray(body.objectives) ? body.objectives : [];
  const hasDurableRewards = Boolean(
    plan?.nodes.some(
      (node) => node.nodeType === "action.quest-reward-item" || node.nodeType === "action.quest-reward-experience",
    ),
  );
  const objectiveAliases = new Set<string>();
  objectives.forEach((raw, index) => validateObjective(context, quest, raw, index, objectiveAliases, conditions));
  validateQuestConditions(context, quest, conditions, hasDurableRewards);
}

function validateQuestHeader(
  context: QuestValidationContext,
  quest: QuestComponent,
  plan: QuestPlan | undefined,
  questAliases: Set<string>,
): void {
  const { diagnostics } = context;
  const body = quest.body;
  const planRef = asRecord(body.completionPlan);
  if (!plan || plan.questKey !== quest.key || planRef.schemaVersion !== plan.schemaVersion)
    diagnostics.push({
      code: "compile.quest.completion-plan-invalid",
      path: `quests.${quest.key}.completionPlan`,
      message: "The Quest references a missing or incompatible completion plan.",
      details: { questKey: quest.key, planId: planRef.planId ?? null },
    });
  if (typeof body.title !== "string" || !body.title.trim())
    diagnostics.push({
      code: "compile.quest.title-required",
      path: `quests.${quest.key}.title`,
      message: "The Quest title is required.",
    });
  if (body.activation === undefined)
    diagnostics.push({
      code: "compile.quest.activation-required",
      path: `quests.${quest.key}.activation`,
      message: "The Quest activation condition is required.",
    });
  if (body.completion === undefined)
    diagnostics.push({
      code: "compile.quest.completion-required",
      path: `quests.${quest.key}.completion`,
      message: "The Quest completion condition is required.",
    });
  if (typeof body.publicAlias === "string" && questAliases.has(body.publicAlias))
    diagnostics.push({
      code: "compile.quest.alias-collision",
      path: `quests.${quest.key}.publicAlias`,
      message: `The Quest alias "${body.publicAlias}" is duplicated.`,
    });
  if (typeof body.publicAlias === "string") questAliases.add(body.publicAlias);
}

function questStoryText(
  context: QuestValidationContext,
  quest: QuestComponent,
  path: string,
  text: unknown,
  surface: "quest-title" | "quest-display",
): void {
  if (typeof text !== "string") return;
  for (const issue of storyTextIssues(text, STORY_TEXT_CONTEXT[surface], {
    variables: context.variableByKey,
    externals: context.externalByKey,
  }))
    context.diagnostics.push({
      code: `compile.quest.${issue.code}`,
      path: `quests.${quest.key}.${path}`,
      message: issue.message,
      details: { questKey: quest.key, ...(issue.token ? { token: issue.token } : {}) },
    });
}

function validateObjective(
  context: QuestValidationContext,
  quest: QuestComponent,
  raw: unknown,
  index: number,
  objectiveAliases: Set<string>,
  conditions: Array<{ path: string; value: unknown }>,
): void {
  const { diagnostics } = context;
  const objective = asRecord(raw);
  for (const issue of objectiveRequiredFieldIssues(objective))
    diagnostics.push({
      code: issue.code,
      path: `quests.${quest.key}.objectives.${index}.${issue.field}`,
      message: issue.message,
    });
  if (typeof objective.publicAlias === "string" && objectiveAliases.has(objective.publicAlias))
    diagnostics.push({
      code: "compile.quest.objective-alias-collision",
      path: `quests.${quest.key}.objectives.${index}.publicAlias`,
      message: `The Objective alias "${objective.publicAlias}" is duplicated in the Quest.`,
    });
  if (typeof objective.publicAlias === "string") objectiveAliases.add(objective.publicAlias);
  questStoryText(context, quest, `objectives.${index}.display`, objective.display, "quest-display");
  if (objective.visibleWhen) conditions.push({ path: `objectives.${index}.visibleWhen`, value: objective.visibleWhen });
  if (objective.completedWhen)
    conditions.push({ path: `objectives.${index}.completedWhen`, value: objective.completedWhen });
  if (objective.progress !== undefined) validateObjectiveProgress(context, quest, objective, index);
  validateObjectiveProgressVariable(context, quest, objective, index);
  validateObjectiveReference(context, quest, objective, index);
}

function validateObjectiveProgress(
  context: QuestValidationContext,
  quest: QuestComponent,
  objective: Record<string, unknown>,
  index: number,
): void {
  const { variableByKey, externalByKey } = context;
  const progress = asRecord(objective.progress);
  const nonIntegerSides = (["current", "target"] as const).filter((side) => {
    const operand = asRecord(progress[side]);
    const definition = operandDefinition(operand, variableByKey, externalByKey);
    const integer = operand.kind === "literal" ? Number.isInteger(operand.value) : definition?.type === "integer";
    return !integer && (operand.kind === "literal" || definition !== undefined);
  });
  if (nonIntegerSides.length)
    context.diagnostics.push({
      code: "compile.quest.objective-progress-invalid",
      path: `quests.${quest.key}.objectives.${index}.progress`,
      message: `Progress requires whole numbers: ${nonIntegerSides.map((side) => (side === "current" ? "the count" : "the target")).join(" and ")} ${nonIntegerSides.length > 1 ? "are not" : "is not"}.`,
      details: { questKey: quest.key, reason: "not-integer", sides: nonIntegerSides },
    });
}

function validateObjectiveProgressVariable(
  context: QuestValidationContext,
  quest: QuestComponent,
  objective: Record<string, unknown>,
  index: number,
): void {
  const { diagnostics, variableByKey } = context;
  const progressKey = objectiveProgressKey(objective);
  if (typeof progressKey !== "string") return;
  const variable = variableByKey.get(progressKey);
  const expectedType = objective.type === "kill-entity" ? "integer" : "boolean";
  if (!variable || variable.type !== expectedType || variable.scope !== "player")
    diagnostics.push({
      code: "compile.quest.progress-variable-invalid",
      path: `quests.${quest.key}.objectives.${index}`,
      message: `The Objective requires a valid ${expectedType} player variable: "${progressKey}".`,
      details: { questKey: quest.key, progressKey, expectedType },
    });
  if (objective.type === "kill-entity" && variable) {
    const constraints = asRecord(variable.constraints);
    if (
      variable.initialValue !== 0 ||
      constraints.min !== 0 ||
      typeof constraints.max !== "number" ||
      constraints.max < Number(objective.target)
    )
      diagnostics.push({
        code: "compile.quest.kill-counter-bounds",
        path: `quests.${quest.key}.objectives.${index}.progressVariableKey`,
        message: `The Kill Objective variable "${progressKey}" must start at 0, have a min of 0 and a max of at least ${objective.target}.`,
        details: { questKey: quest.key, progressKey, target: objective.target },
      });
  }
}

function validateObjectiveReference(
  context: QuestValidationContext,
  quest: QuestComponent,
  objective: Record<string, unknown>,
  index: number,
): void {
  const locationTarget = objective.type === "reach-location" ? asRecord(objective.target) : null;
  const reference = objective.type === "interact-npc" ? objective.npcKey : locationTarget?.key;
  if (typeof reference !== "string") return;
  const placement = context.semanticPlacements.get(reference);
  const expectedKind = objective.type === "interact-npc" ? CONTENT_KIND.NPC : locationTarget?.kind;
  const actualKind = placement?.kind;
  const actualSemanticKind = placement?.kind === "world-point" ? placement.body.kind : undefined;
  const referencePath =
    objective.type === "reach-location"
      ? `quests.${quest.key}.objectives.${index}.target.key`
      : `quests.${quest.key}.objectives.${index}.npcKey`;
  const valid = referenceMatchesKind(objective.type, locationTarget?.kind, actualKind, placement?.body.kind);
  if (!placement)
    context.diagnostics.push({
      code: "compile.quest.semantic-reference-missing",
      path: referencePath,
      message: `The Objective references the missing semantic resource "${reference}".`,
      details: { questKey: quest.key, reference },
    });
  else if (!valid) {
    const semanticSuffix = actualSemanticKind ? ` (${actualSemanticKind})` : "";
    context.diagnostics.push({
      code: "compile.quest.semantic-reference-kind",
      path: referencePath,
      message: `The Objective references "${reference}" as ${expectedKind}, but the resource is ${actualKind}${semanticSuffix}.`,
      details: {
        questKey: quest.key,
        reference,
        expectedKind,
        actualKind,
        ...(actualSemanticKind ? { actualSemanticKind } : {}),
      },
    });
  }
}

function validateQuestConditions(
  context: QuestValidationContext,
  quest: QuestComponent,
  conditions: Array<{ path: string; value: unknown }>,
  hasDurableRewards: boolean,
): void {
  const { diagnostics, variableByKey, externalByKey, variables, externalValues } = context;
  for (const entry of conditions) {
    skipMalformedStoryCondition(() => {
      const analysis = analyzeStoryCondition(entry.value);
      if (entry.path === "completion" && hasDurableRewards && analysis.externalReferences.size > 0) {
        diagnostics.push({
          code: "compile.quest.reward-completion-external-value",
          path: `quests.${quest.key}.completion`,
          message: "Rewards require completion based on durable player Story State; External Values are not allowed.",
          details: { questKey: quest.key, externalKeys: [...analysis.externalReferences].sort(compareCodeUnits) },
        });
      }
      if (entry.path === "completion" && hasDurableRewards) {
        const nonPlayerVariableKeys = [...analysis.references]
          .filter((variableKey) => {
            const variable = variableByKey.get(variableKey);
            return variable !== undefined && variable.scope !== "player";
          })
          .sort(compareCodeUnits);
        if (nonPlayerVariableKeys.length > 0)
          diagnostics.push({
            code: "compile.quest.reward-completion-non-player-state",
            path: `quests.${quest.key}.completion`,
            message:
              "Rewards require completion based only on durable player Story State; server variables are not allowed.",
            details: { questKey: quest.key, variableKeys: nonPlayerVariableKeys },
          });
      }
      const typeIssue = storyConditionTypeIssue(entry.value, variableByKey, externalByKey);
      if (typeIssue)
        diagnostics.push({
          code: "compile.quest.condition-type",
          path: `quests.${quest.key}.${entry.path}`,
          message: typeIssue,
        });
      for (const variableKey of analysis.references)
        if (!variables.has(variableKey))
          diagnostics.push({
            code: "compile.quest.variable-missing",
            path: `quests.${quest.key}.${entry.path}`,
            message: `The Quest references the missing variable "${variableKey}".`,
            details: { questKey: quest.key, variableKey },
          });
      for (const externalKey of analysis.externalReferences)
        if (!externalValues.has(externalKey))
          diagnostics.push({
            code: "compile.quest.external-value-missing",
            path: `quests.${quest.key}.${entry.path}`,
            message: `The Quest references the missing External Value "${externalKey}".`,
            details: { questKey: quest.key, externalKey },
          });
    });
  }
}

export function skipMalformedStoryCondition(check: () => void): void {
  try {
    check();
  } catch {
    return;
  }
}

export function validateVariableAliases(resources: RuntimeResource[]): void {
  const aliases = new Set<string>();
  for (const resource of resources) {
    if (resource.kind !== CONTENT_KIND.VARIABLE) continue;
    const alias = resource.body.publicAlias;
    if (typeof alias !== "string") continue;
    if (aliases.has(alias)) {
      throw new RuntimeCompilationError([
        {
          code: "compile.variable-alias-collision",
          path: `variables.${alias}.publicAlias`,
          message: `Two variables publish the same alias "${alias}".`,
          details: { alias },
        },
      ]);
    }
    aliases.add(alias);
  }
}

export function storyMutationDiagnostic(
  candidate: PublishCaptureCandidate,
  config: Record<string, unknown>,
  path: string,
  code: string,
): AuthoringResourceDiagnostic | null {
  const key = typeof config.variableKey === "string" ? config.variableKey : "";
  const variable = candidate.composition.components.find(
    (component) => component.kind === CONTENT_KIND.VARIABLE && component.key === key,
  );
  if (!variable)
    return { code, path: `${path}.variableKey`, message: `The variable "${key}" does not exist in this Composition.` };
  const eventWrittenKillProgress = candidate.composition.components
    .filter((component) => component.kind === CONTENT_KIND.QUEST)
    .flatMap((component) =>
      Array.isArray(asRecord(component.body).objectives) ? (asRecord(component.body).objectives as unknown[]) : [],
    )
    .map(asRecord)
    .some(
      (objective) =>
        objective.type === "kill-entity" && objective.tracking !== "external" && objective.progressVariableKey === key,
    );
  if (eventWrittenKillProgress)
    return {
      code: "compile.story.single-writer-conflict",
      path: `${path}.variableKey`,
      message: `The variable "${key}" is updated by Kill Objective events and cannot be changed by a Story action.`,
    };
  return storyMutationValueDiagnostic(variable.body, config, path, code);
}
