import { z } from "zod";
import { CONTENT_KIND, STORY_DECIMAL_PATTERN } from "@apeyron-engineering/shared-types";
import type { ContentKindSpec } from "engine/modules/authoring/schemas/content-kind.ts";

const PUBLIC_ALIAS = /^[a-z][a-z0-9_]{0,63}$/;
const ENUM_VALUE = /^[a-z][a-z0-9_-]{0,31}$/;
const scope = z.enum(["player", "server"]);
const publicAlias = z.string().regex(PUBLIC_ALIAS).optional();
const evolution = z
  .discriminatedUnion("mode", [
    z.object({ mode: z.literal("reset") }).strict(),
    z
      .object({
        mode: z.literal("rename"),
        fromKey: z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/),
      })
      .strict(),
    z
      .object({
        mode: z.literal("migrate"),
        fromKey: z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/),
      })
      .strict(),
    z
      .object({
        mode: z.literal("retain"),
        fromKey: z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/),
      })
      .strict(),
  ])
  .optional();

const booleanVariable = z
  .object({
    type: z.literal("boolean"),
    scope,
    initialValue: z.boolean(),
    publicAlias,
    evolution,
  })
  .strict();

const integerVariable = z
  .object({
    type: z.literal("integer"),
    scope,
    initialValue: z.number().int(),
    constraints: z
      .object({
        min: z.number().int(),
        max: z.number().int(),
      })
      .strict(),
    publicAlias,
    evolution,
  })
  .strict()
  .superRefine((value, context) => {
    if (value.constraints.min > value.constraints.max) {
      context.addIssue({
        code: "custom",
        path: ["constraints", "min"],
        message: "The minimum cannot exceed the maximum.",
      });
    }
    if (value.initialValue < value.constraints.min || value.initialValue > value.constraints.max) {
      context.addIssue({ code: "custom", path: ["initialValue"], message: "The initial value is outside the limits." });
    }
  });

const decimalString = z
  .string()
  .max(28)
  .regex(STORY_DECIMAL_PATTERN, "Use at most 18 integer digits and 8 decimal places, with no exponent.");
const decimalVariable = z
  .object({
    type: z.literal("decimal"),
    scope,
    initialValue: decimalString,
    constraints: z
      .object({
        min: decimalString,
        max: decimalString,
        scale: z.number().int().min(0).max(8),
      })
      .strict(),
    publicAlias,
    evolution,
  })
  .strict()
  .superRefine((value, context) => {
    // Field validation has already reported malformed strings; never feed them to BigInt.
    if (
      ![value.initialValue, value.constraints.min, value.constraints.max].every((part) =>
        STORY_DECIMAL_PATTERN.test(part),
      )
    )
      return;
    const min = decimalParts(value.constraints.min);
    const max = decimalParts(value.constraints.max);
    const initial = decimalParts(value.initialValue);
    if (compareDecimal(min, max) > 0) {
      context.addIssue({
        code: "custom",
        path: ["constraints", "min"],
        message: "The minimum cannot exceed the maximum.",
      });
    }
    if (initial.scale > value.constraints.scale) {
      context.addIssue({
        code: "custom",
        path: ["initialValue"],
        message: "The initial value exceeds the declared scale.",
      });
    }
    if (min.scale > value.constraints.scale) {
      context.addIssue({
        code: "custom",
        path: ["constraints", "min"],
        message: "The minimum exceeds the declared scale.",
      });
    }
    if (max.scale > value.constraints.scale) {
      context.addIssue({
        code: "custom",
        path: ["constraints", "max"],
        message: "The maximum exceeds the declared scale.",
      });
    }
    if (compareDecimal(initial, min) < 0 || compareDecimal(initial, max) > 0) {
      context.addIssue({ code: "custom", path: ["initialValue"], message: "The initial value is outside the limits." });
    }
  });

const enumVariable = z
  .object({
    type: z.literal("enum"),
    scope,
    initialValue: z.string().regex(ENUM_VALUE),
    constraints: z
      .object({
        values: z.array(z.string().regex(ENUM_VALUE)).min(1).max(64),
      })
      .strict(),
    publicAlias,
    evolution,
  })
  .strict()
  .superRefine((value, context) => {
    if (new Set(value.constraints.values).size !== value.constraints.values.length) {
      context.addIssue({ code: "custom", path: ["constraints", "values"], message: "Enum values must be unique." });
    }
    if (!value.constraints.values.includes(value.initialValue)) {
      context.addIssue({
        code: "custom",
        path: ["initialValue"],
        message: "The initial value must be one of the enum values.",
      });
    }
  });

export const variableBodySchema = z.discriminatedUnion("type", [
  booleanVariable,
  integerVariable,
  decimalVariable,
  enumVariable,
]);

export const variableKind: ContentKindSpec = {
  kind: CONTENT_KIND.VARIABLE,
  label: "Variable",
  hint: "A persistent story value, per player or per server",
  schemaVersion: 1,
  requiredCapabilities: ["story-state"],
  allowedOwners: ["component"],
  schema: variableBodySchema,
  normalize: (body) => normalizeVariable(body),
};

interface DecimalParts {
  coefficient: bigint;
  scale: number;
}

function decimalParts(value: string): DecimalParts {
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [integer, fraction = ""] = unsigned.split(".");
  const coefficient = BigInt(`${negative ? "-" : ""}${integer}${fraction}`);
  return { coefficient, scale: fraction.length };
}

function compareDecimal(left: DecimalParts, right: DecimalParts): number {
  const scale = Math.max(left.scale, right.scale);
  const leftScaled = left.coefficient * 10n ** BigInt(scale - left.scale);
  const rightScaled = right.coefficient * 10n ** BigInt(scale - right.scale);
  return leftScaled < rightScaled ? -1 : leftScaled > rightScaled ? 1 : 0;
}

function trimTrailingZeros(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === "0") end -= 1;
  return text.slice(0, end);
}

function canonicalDecimal(value: string): string {
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [integer = "", rawFraction = ""] = unsigned.split(".");
  const fraction = trimTrailingZeros(rawFraction);
  const zero = BigInt(integer) === 0n && (!fraction || BigInt(fraction) === 0n);
  const fractionSuffix = fraction ? `.${fraction}` : "";
  return `${negative && !zero ? "-" : ""}${BigInt(integer).toString()}${fractionSuffix}`;
}

function normalizeVariable(body: Record<string, unknown>): Record<string, unknown> {
  if (body.type !== "decimal") return body;
  const constraints = body.constraints as { min: string; max: string; scale: number };
  return {
    ...body,
    initialValue: canonicalDecimal(body.initialValue as string),
    constraints: {
      ...constraints,
      min: canonicalDecimal(constraints.min),
      max: canonicalDecimal(constraints.max),
    },
  };
}
