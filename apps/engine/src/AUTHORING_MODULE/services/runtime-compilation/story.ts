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
import { RuntimeCompilationError } from "../runtime-kind-compiler.registry.ts";
import { asRecord } from "./resources.ts";

export function validateVariableEvolutionReferences(candidate: PublishCaptureCandidate): void {
  const variables = new Map(
    candidate.composition.components
      .filter((component) => component.kind === CONTENT_KIND.VARIABLE)
      .map((component) => [component.key, component]),
  );
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  for (const [key, variable] of variables) {
    const body = variable.body as Record<string, unknown>;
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
    const body = resource.body as Record<string, unknown>;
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
      requiredCapabilities: [...capabilities].sort(),
    };
  });
}

/** Objective fields publication requires. Save-time MCP warnings reuse it so codes cannot drift. */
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
  const requiredByType =
    objective.type === "condition"
      ? ["completedWhen"]
      : objective.type === "kill-entity"
        ? ["entityType", "target", "progressVariableKey"]
        : objective.type === "interact-npc"
          ? ["npcKey", "completionVariableKey"]
          : ["target", "completionVariableKey"];
  for (const field of requiredByType)
    if (objective[field] === undefined || objective[field] === "")
      issues.push({
        code: "compile.quest.objective-field-required",
        field,
        message: `The Objective field "${field}" is required.`,
      });
  return issues;
}

export function validateQuestReferences(candidate: PublishCaptureCandidate): void {
  const variableComponents = candidate.composition.components.filter(
    (component) => component.kind === CONTENT_KIND.VARIABLE,
  );
  const variables = new Set(variableComponents.map((component) => component.key));
  const variableByKey = new Map(
    variableComponents.map((component) => [component.key, component.body as Record<string, unknown>]),
  );
  const externalValues = new Set(
    candidate.composition.components
      .filter((component) => component.kind === CONTENT_KIND.EXTERNAL_VALUE)
      .map((component) => component.key),
  );
  const externalByKey = new Map(
    candidate.composition.components
      .filter((component) => component.kind === CONTENT_KIND.EXTERNAL_VALUE)
      .map((component) => [component.key, component.body as Record<string, unknown>]),
  );
  const semanticPlacements = new Map(candidate.composition.placements.map((placement) => [placement.key, placement]));
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  const questAliases = new Set<string>();
  const completionPlans = new Map((candidate.flowBook?.completionPlans ?? []).map((plan) => [plan.planId, plan]));
  for (const quest of candidate.composition.components.filter((component) => component.kind === CONTENT_KIND.QUEST)) {
    const body = quest.body as Record<string, unknown>;
    const planRef = asRecord(body.completionPlan);
    const plan = typeof planRef.planId === "string" ? completionPlans.get(planRef.planId) : undefined;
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
    const conditions: Array<{ path: string; value: unknown }> = [
      { path: "activation", value: body.activation },
      { path: "completion", value: body.completion },
    ];
    // ADR-0137: every player-facing Quest text is checked against the published Story rows.
    const storyText = (path: string, text: unknown, surface: "quest-title" | "quest-display") => {
      if (typeof text !== "string") return;
      for (const issue of storyTextIssues(text, STORY_TEXT_CONTEXT[surface], {
        variables: variableByKey,
        externals: externalByKey,
      }))
        diagnostics.push({
          code: `compile.quest.${issue.code}`,
          path: `quests.${quest.key}.${path}`,
          message: issue.message,
          details: { questKey: quest.key, ...(issue.token ? { token: issue.token } : {}) },
        });
    };
    storyText("title", body.title, "quest-title");
    storyText("completionDisplay", body.completionDisplay, "quest-title");
    const objectives = Array.isArray(body.objectives) ? body.objectives : [];
    const hasDurableRewards = Boolean(
      plan?.nodes.some(
        (node) => node.nodeType === "action.quest-reward-item" || node.nodeType === "action.quest-reward-experience",
      ),
    );
    const objectiveAliases = new Set<string>();
    objectives.forEach((raw, index) => {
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
      storyText(`objectives.${index}.display`, objective.display, "quest-display");
      if (objective.visibleWhen)
        conditions.push({ path: `objectives.${index}.visibleWhen`, value: objective.visibleWhen });
      if (objective.completedWhen)
        conditions.push({ path: `objectives.${index}.completedWhen`, value: objective.completedWhen });
      if (objective.progress !== undefined) {
        const progress = asRecord(objective.progress);
        const nonIntegerSides = (["current", "target"] as const).filter((side) => {
          const operand = asRecord(progress[side]);
          // A missing Variable or External Value is already reported through the Requirement that holds it.
          const definition =
            operand.kind === "variable"
              ? variableByKey.get(String(operand.variableKey))
              : operand.kind === "external"
                ? externalByKey.get(String(operand.externalKey))
                : undefined;
          const integer = operand.kind === "literal" ? Number.isInteger(operand.value) : definition?.type === "integer";
          return !integer && (operand.kind === "literal" || definition !== undefined);
        });
        if (nonIntegerSides.length)
          diagnostics.push({
            code: "compile.quest.objective-progress-invalid",
            path: `quests.${quest.key}.objectives.${index}.progress`,
            message: `Progress requires whole numbers: ${nonIntegerSides.map((side) => (side === "current" ? "the count" : "the target")).join(" and ")} ${nonIntegerSides.length > 1 ? "are not" : "is not"}.`,
            details: { questKey: quest.key, reason: "not-integer", sides: nonIntegerSides },
          });
      }
      const progressKey =
        objective.type === "kill-entity"
          ? objective.progressVariableKey
          : objective.type === "interact-npc" || objective.type === "reach-location"
            ? objective.completionVariableKey
            : null;
      if (typeof progressKey === "string") {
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
      const locationTarget = objective.type === "reach-location" ? asRecord(objective.target) : null;
      const reference = objective.type === "interact-npc" ? objective.npcKey : locationTarget?.key;
      if (typeof reference === "string") {
        const placement = semanticPlacements.get(reference);
        const expectedKind = objective.type === "interact-npc" ? CONTENT_KIND.NPC : locationTarget?.kind;
        const actualKind = placement?.kind;
        const actualSemanticKind = placement?.kind === "world-point" ? placement.body.kind : undefined;
        const referencePath =
          objective.type === "reach-location"
            ? `quests.${quest.key}.objectives.${index}.target.key`
            : `quests.${quest.key}.objectives.${index}.npcKey`;
        const valid =
          objective.type === "interact-npc"
            ? actualKind === CONTENT_KIND.NPC
            : locationTarget?.kind === "region"
              ? actualKind === CONTENT_KIND.REGION
              : locationTarget?.kind === "poi"
                ? actualKind === "world-point" && placement?.body.kind === "poi"
                : false;
        if (!placement)
          diagnostics.push({
            code: "compile.quest.semantic-reference-missing",
            path: referencePath,
            message: `The Objective references the missing semantic resource "${reference}".`,
            details: { questKey: quest.key, reference },
          });
        else if (!valid)
          diagnostics.push({
            code: "compile.quest.semantic-reference-kind",
            path: referencePath,
            message: `The Objective references "${reference}" as ${expectedKind}, but the resource is ${actualKind}${actualSemanticKind ? ` (${actualSemanticKind})` : ""}.`,
            details: {
              questKey: quest.key,
              reference,
              expectedKind,
              actualKind,
              ...(actualSemanticKind ? { actualSemanticKind } : {}),
            },
          });
      }
    });
    for (const entry of conditions) {
      try {
        const analysis = analyzeStoryCondition(entry.value);
        if (entry.path === "completion" && hasDurableRewards && analysis.externalReferences.size > 0) {
          diagnostics.push({
            code: "compile.quest.reward-completion-external-value",
            path: `quests.${quest.key}.completion`,
            message: "Rewards require completion based on durable player Story State; External Values are not allowed.",
            details: { questKey: quest.key, externalKeys: [...analysis.externalReferences].sort() },
          });
        }
        if (entry.path === "completion" && hasDurableRewards) {
          const nonPlayerVariableKeys = [...analysis.references]
            .filter((variableKey) => {
              const variable = variableByKey.get(variableKey);
              return variable !== undefined && variable.scope !== "player";
            })
            .sort();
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
      } catch {
        /* schema validation already supplies the structural diagnostic */
      }
    }
  }
  if (diagnostics.length) throw new RuntimeCompilationError(diagnostics);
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
  return storyMutationValueDiagnostic(variable.body as Record<string, unknown>, config, path, code);
}
