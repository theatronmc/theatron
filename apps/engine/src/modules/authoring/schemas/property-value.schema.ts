import { z } from "zod";

export const namespacedKey = z.string().regex(/^[a-z0-9_.-]+:[a-z0-9_./-]+$/);

export const propertyValue = z.discriminatedUnion("type", [
  z.object({ type: z.literal("flag") }).strict(),
  z.object({ type: z.literal("boolean"), value: z.boolean() }).strict(),
  z.object({ type: z.literal("integer"), value: z.number().int() }).strict(),
  z.object({ type: z.literal("decimal"), value: z.number() }).strict(),
  z.object({ type: z.literal("text"), value: z.string() }).strict(),
  z.object({ type: z.literal("rich-text"), value: z.union([z.string(), z.array(z.string())]) }).strict(),
  z.object({ type: z.literal("namespaced-key"), value: namespacedKey }).strict(),
  z.object({ type: z.literal("color"), value: z.number().int().min(0).max(0xffffff) }).strict(),
  z.object({ type: z.literal("list"), value: z.array(z.unknown()) }).strict(),
  z.object({ type: z.literal("object"), value: z.record(z.string(), z.unknown()) }).strict(),
]);
