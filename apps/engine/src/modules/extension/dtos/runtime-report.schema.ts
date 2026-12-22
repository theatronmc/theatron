import { z } from "zod";
import {
  EXTENSION_BLOCKED_REASONS,
  EXTENSION_ORIGINS,
  LOCAL_EXTENSION_LIMITS,
  PROVIDER_PLUGIN_PATTERN,
  PROVIDER_VERSIONS_PATTERN,
  extensionStandardSchema,
} from "@apeyron-engineering/shared-types/extensions";

const manifestRules = extensionStandardSchema.$defs.manifest.properties;
const resourceKey = extensionStandardSchema.$defs.resourceKey;

export const extensionId = z.string().max(manifestRules.id.maxLength).regex(new RegExp(manifestRules.id.pattern));
export const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
export const extensionOrigin = z.enum(EXTENSION_ORIGINS);
export const extensionBlockedReason = z.enum(EXTENSION_BLOCKED_REASONS);

const providerIssueFields = {
  plugin: z.string().max(64).regex(new RegExp(PROVIDER_PLUGIN_PATTERN)),
  state: z.enum(["missing", "incompatible"]),
  foundVersion: z.string().min(1).max(64).optional(),
  required: z.string().max(64).regex(new RegExp(PROVIDER_VERSIONS_PATTERN)).optional(),
};

export const providerIssues = <Extra extends z.ZodRawShape = Record<never, never>>(max: number, extra?: Extra) =>
  z
    .array(z.strictObject({ ...(extra ?? ({} as Extra)), ...providerIssueFields }))
    .min(1)
    .max(max);

export const skippedGraphs = z
  .array(z.string().max(resourceKey.maxLength).regex(new RegExp(resourceKey.pattern)))
  .min(1)
  .max(LOCAL_EXTENSION_LIMITS.skippedGraphs);

export const reasonMatchesState = (state: string, reason: unknown) => (state === "blocked") === (reason !== undefined);
