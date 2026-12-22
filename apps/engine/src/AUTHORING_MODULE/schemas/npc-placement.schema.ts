import { z } from "zod";
import { UnprocessableEntityException } from "@nestjs/common";
import { scopedFlowSchema } from "./scoped-flow.schema.ts";
import { npcScalePropertyIsValid, normalizeNpcScaleProperties } from "./npc-scale.schema.ts";
import {
  NPC_ORIENTATION_PITCH_MAX,
  NPC_ORIENTATION_PITCH_MIN,
  normalizeNpcPitch,
  normalizeNpcYaw,
} from "@apeyron-engineering/shared-types";

const namespacedKey = z.string().regex(/^[a-z0-9_.-]+:[a-z0-9_./-]+$/);
const propertyValue = z.discriminatedUnion("type", [
  z.object({ type: z.literal("flag") }).strict(),
  z.object({ type: z.literal("boolean"), value: z.boolean() }).strict(),
  z.object({ type: z.literal("integer"), value: z.number().int() }).strict(),
  z.object({ type: z.literal("decimal"), value: z.number().finite() }).strict(),
  z.object({ type: z.literal("text"), value: z.string() }).strict(),
  z.object({ type: z.literal("rich-text"), value: z.union([z.string(), z.array(z.string())]) }).strict(),
  z.object({ type: z.literal("namespaced-key"), value: namespacedKey }).strict(),
  z.object({ type: z.literal("color"), value: z.number().int().min(0).max(0xffffff) }).strict(),
  z.object({ type: z.literal("list"), value: z.array(z.unknown()) }).strict(),
  z.object({ type: z.literal("object"), value: z.record(z.string(), z.unknown()) }).strict(),
]);

export const npcPlacementSchema = z
  .object({
    key: namespacedKey.optional(),
    definitionKey: namespacedKey,
    worldKey: z.string().min(1).max(120).optional(),
    world: z.string().min(1).max(120).nullable().optional(),
    x: z.number().finite(),
    y: z.number().finite().nullable().optional(),
    z: z.number().finite(),
    yaw: z.number().finite().optional(),
    pitch: z.number().finite().optional(),
    position: z
      .object({
        x: z.number().finite(),
        y: z.number().finite().nullable().optional(),
        z: z.number().finite(),
        yaw: z.number().finite().optional(),
        pitch: z.number().finite().optional(),
      })
      .strict()
      .optional(),
    overrides: z.record(namespacedKey, propertyValue).optional(),
    flow: scopedFlowSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!npcScalePropertyIsValid(value.overrides)) {
      ctx.addIssue({
        code: "custom",
        path: ["overrides", "theatron:npc.appearance.scale"],
        message: "NPC scale must be a finite value between 0.0625 and 16",
      });
    }

    const flatYaw = value.yaw;
    const nestedYaw = value.position?.yaw;
    if (
      flatYaw !== undefined &&
      nestedYaw !== undefined &&
      Number.isFinite(flatYaw) &&
      Number.isFinite(nestedYaw) &&
      normalizeNpcYaw(flatYaw) !== normalizeNpcYaw(nestedYaw)
    ) {
      ctx.addIssue({ code: "custom", path: ["position", "yaw"], message: "NPC flat and nested yaw must match." });
    }
    const flatPitch = value.pitch;
    const nestedPitch = value.position?.pitch;
    if (flatPitch !== undefined && nestedPitch !== undefined && flatPitch !== nestedPitch) {
      ctx.addIssue({ code: "custom", path: ["position", "pitch"], message: "NPC flat and nested pitch must match." });
    }
    if (
      flatPitch !== undefined &&
      Number.isFinite(flatPitch) &&
      (flatPitch < NPC_ORIENTATION_PITCH_MIN || flatPitch > NPC_ORIENTATION_PITCH_MAX)
    ) {
      ctx.addIssue({ code: "custom", path: ["pitch"], message: "NPC pitch must be between -90 and 90 degrees." });
    }
    if (
      nestedPitch !== undefined &&
      Number.isFinite(nestedPitch) &&
      (nestedPitch < NPC_ORIENTATION_PITCH_MIN || nestedPitch > NPC_ORIENTATION_PITCH_MAX)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["position", "pitch"],
        message: "NPC pitch must be between -90 and 90 degrees.",
      });
    }
  })
  .transform((value) => ({
    ...value,
    ...(value.yaw !== undefined ? { yaw: normalizeNpcYaw(value.yaw) } : {}),
    ...(value.pitch !== undefined ? { pitch: normalizeNpcPitch(value.pitch) } : {}),
    ...(value.position
      ? {
          position: {
            ...value.position,
            ...(value.position.yaw !== undefined ? { yaw: normalizeNpcYaw(value.position.yaw) } : {}),
            ...(value.position.pitch !== undefined ? { pitch: normalizeNpcPitch(value.position.pitch) } : {}),
          },
        }
      : {}),
    ...(value.overrides ? { overrides: normalizeNpcScaleProperties(value.overrides) } : {}),
  }));

export function validateNpcPlacementBody(body: unknown): Record<string, unknown> {
  const result = npcPlacementSchema.safeParse(body);
  if (!result.success) {
    throw new UnprocessableEntityException({
      message: "The NPC placement is not valid.",
      kind: "npc",
      issues: result.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
        code: issue.code,
      })),
    });
  }
  return result.data as Record<string, unknown>;
}
