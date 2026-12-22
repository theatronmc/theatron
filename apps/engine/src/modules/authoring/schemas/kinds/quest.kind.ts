import { z } from "zod";
import {
  CONTENT_KIND,
  QUEST_ONE_SHOT_COMPLETION_RUNTIME_CAPABILITY,
  QUEST_OBJECTIVE_TARGET_LIMITS,
  STORY_CONDITION_LIMITS,
  analyzeStoryCondition,
  STORY_TEXT_CONTEXT,
  storyTextIssues,
} from "@apeyron-engineering/shared-types";
import type { ContentKindSpec } from "engine/modules/authoring/schemas/content-kind.ts";

const KEY = /^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/;
const ENTITY = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;
const condition = z.unknown().superRefine((value, context) => {
  try {
    analyzeStoryCondition(value);
  } catch (error) {
    context.addIssue({ code: "custom", message: error instanceof Error ? error.message : "Invalid condition." });
  }
});
/** Player-facing Quest text: Story tokens plus the surface's own context names (ADR-0137). */
const storyText = (surface: "quest-title" | "quest-display", max: number) =>
  z
    .string()
    .max(max)
    .superRefine((value, context) => {
      for (const issue of storyTextIssues(value, STORY_TEXT_CONTEXT[surface]))
        context.addIssue({ code: "custom", message: issue.message });
    });
const display = storyText("quest-display", 256).pipe(z.string().min(1));
const optionalCompletionDisplay = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() || undefined : value),
  storyText("quest-title", 256).pipe(z.string().min(1)).optional(),
);
const base = {
  key: z.string().regex(KEY),
  publicAlias: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  name: z.string().max(128),
  display: display.optional(),
  visibleWhen: condition.optional(),
  tracking: z.literal("external").optional(),
};
const locationTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("region"), key: z.string().regex(KEY) }).strict(),
  z.object({ kind: z.literal("poi"), key: z.string().regex(KEY) }).strict(),
]);
const objectiveTarget = z.number().int().min(QUEST_OBJECTIVE_TARGET_LIMITS.min).max(QUEST_OBJECTIVE_TARGET_LIMITS.max);
const countOperand = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("variable"), variableKey: z.string().regex(KEY) }).strict(),
  z.object({ kind: z.literal("external"), externalKey: z.string().regex(KEY) }).strict(),
]);
/** ADR-0135: a generic Objective's compiled progress; the Requirements still decide completion. */
const progress = z
  .object({
    current: countOperand,
    target: z.union([countOperand, z.object({ kind: z.literal("literal"), value: objectiveTarget }).strict()]),
  })
  .strict();
const objective = z.discriminatedUnion("type", [
  z
    .object({
      ...base,
      type: z.literal("condition"),
      completedWhen: condition.optional(),
      progress: progress.optional(),
    })
    .strict(),
  z
    .object({
      ...base,
      type: z.literal("kill-entity"),
      entityType: z.string().regex(ENTITY).optional(),
      target: objectiveTarget.optional(),
      progressVariableKey: z.string().regex(KEY).optional(),
    })
    .strict(),
  z
    .object({
      ...base,
      type: z.literal("interact-npc"),
      npcKey: z.string().regex(KEY).optional(),
      completionVariableKey: z.string().regex(KEY).optional(),
    })
    .strict(),
  z
    .object({
      ...base,
      type: z.literal("reach-location"),
      target: locationTarget.optional(),
      completionVariableKey: z.string().regex(KEY).optional(),
    })
    .strict(),
]);
const completionPlan = z
  .object({
    planId: z.string().min(1).max(256),
    schemaVersion: z.literal(1),
    questKey: z.string().regex(KEY),
    planVersion: z.number().int().min(1),
    deploymentId: z.string().min(1).max(256),
    contentHash: z.string().regex(/^[0-9a-f]{64}$/),
    graph: z.record(z.string(), z.unknown()),
    actions: z
      .array(
        z
          .object({
            key: z.string().min(1).max(256),
            nodeType: z.string().min(1).max(128),
            recoveryClass: z.enum(["durable-idempotent", "durable-at-most-once", "ephemeral"]),
            config: z.record(z.string(), z.unknown()),
          })
          .strict(),
      )
      .max(256),
    requiredCapabilities: z.array(z.string().min(1)).max(64),
  })
  .strict();
const sidebarTextStyle = z
  .object({
    color: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
    decorations: z
      .object({
        bold: z.literal(true).optional(),
        italic: z.literal(true).optional(),
        underline: z.literal(true).optional(),
        strikethrough: z.literal(true).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
const questSchema = z
  .object({
    title: storyText("quest-title", 128),
    publicAlias: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
    completionDisplay: optionalCompletionDisplay,
    objectiveMode: z.enum(["any-order", "sequential"]).optional(),
    sidebarFormat: z
      .object({
        title: sidebarTextStyle,
        active: sidebarTextStyle,
        completed: sidebarTextStyle,
        progress: sidebarTextStyle,
        titleGap: z.number().int().min(0).max(3).optional(),
        objectiveGap: z.number().int().min(0).max(3).optional(),
        bossBar: z
          .object({
            mode: z.enum(["objective", "quest"]),
            color: z.enum(["green", "blue", "red", "purple", "pink", "white"]),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    activation: condition.optional(),
    completion: condition.optional(),
    objectives: z.array(objective).max(STORY_CONDITION_LIMITS.dependencyFanOut),
    completionPlan,
  })
  .strict()
  .superRefine((quest, context) => {
    const keys = new Set<string>();
    quest.objectives.forEach((objective, index) => {
      if (keys.has(objective.key))
        context.addIssue({
          code: "custom",
          path: ["objectives", index, "key"],
          message: "Objective keys must be unique.",
        });
      keys.add(objective.key);
    });
  });

export const questKind: ContentKindSpec = {
  kind: CONTENT_KIND.QUEST,
  label: "Quest",
  hint: "Mission derived from the Story State with ordered Objectives",
  schemaVersion: 4,
  requiredCapabilities: ["quest-runtime", "story-state", QUEST_ONE_SHOT_COMPLETION_RUNTIME_CAPABILITY],
  // A Quest is a runtime resource derived from a Flow graph. It has no persisted
  // authoring owner and therefore cannot be created as a generic component.
  allowedOwners: [],
  schema: questSchema,
};
