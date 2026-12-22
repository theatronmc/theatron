import { BadRequestException } from "@nestjs/common";
import { z } from "zod";
import {
  extensionBlockedReason,
  extensionId,
  extensionOrigin,
  providerIssues,
  reasonMatchesState,
  sha256,
  skippedGraphs,
} from "./runtime-report.schema.ts";
import {
  extensionStandardSchema,
  LOCAL_EXTENSION_LIMITS,
  type ExtensionRuntimeObservation,
} from "@apeyron-engineering/shared-types/extensions";

const pin = extensionStandardSchema.$defs.manifest.properties.modules.items.properties;
const uuid = z.uuid().regex(/^[a-f0-9-]+$/);
const generation = z.number().int().min(1).max(2147483647);
export const runtimeSessionQuery = z.strictObject({ sessionId: uuid });
export const runtimeArtifactQuery = z.strictObject({
  sessionId: uuid,
  generation: z.coerce.number().int().min(1).max(2147483647),
  lockDigest: sha256,
});
export const runtimeObservationSchema = z.strictObject({
  protocol: z.literal(1),
  sessionId: uuid,
  generation,
  lockDigest: sha256,
  sequence: generation,
  state: z.enum(["preparing", "restart_required", "blocked", "ready"]),
  reason: z.enum([
    "none",
    "artifact_unavailable",
    "verification_failed",
    "missing_module",
    "activation_failed",
    "restart_required",
  ]),
  loaded: z.array(z.strictObject({ releaseId: uuid, artifactSha256: sha256, manifestSha256: sha256 })).max(128),
  modules: z
    .array(
      z.strictObject({
        id: z.string().regex(new RegExp(pin.id.pattern)).max(pin.id.maxLength),
        version: z.string().max(pin.version.maxLength).regex(new RegExp(pin.version.pattern)),
      }),
    )
    .max(128),
  providerIssues: providerIssues(32, { releaseId: uuid }).optional(),
  skippedGraphs: skippedGraphs.optional(),
  extensions: z
    .array(
      z.strictObject({
        id: extensionId,
        origin: extensionOrigin,
        state: z.enum(["active", "blocked"]),
        reason: extensionBlockedReason.optional(),
      }),
    )
    .max(LOCAL_EXTENSION_LIMITS.reportedStates)
    .optional(),
});

export function parseRuntimeInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new BadRequestException("Invalid extension runtime request");
  return result.data;
}

export function parseObservation(input: unknown): ExtensionRuntimeObservation {
  const report = parseRuntimeInput(runtimeObservationSchema, input);
  if (
    new Set(report.loaded.map((item) => item.releaseId)).size !== report.loaded.length ||
    new Set(report.modules.map((item) => item.id)).size !== report.modules.length
  )
    throw new BadRequestException("Duplicate runtime evidence identity");
  if ((report.state === "ready" || report.state === "preparing") && report.reason !== "none")
    throw new BadRequestException("This state cannot carry a failure reason");
  if (report.state === "restart_required" && report.reason !== "restart_required")
    throw new BadRequestException("Restart status requires its reason");
  if (report.state === "blocked" && ["none", "restart_required"].includes(report.reason))
    throw new BadRequestException("Blocked status requires a failure reason");
  if ((report.providerIssues || report.skippedGraphs) && report.state !== "ready" && report.state !== "blocked")
    throw new BadRequestException("Only a ready or blocked status explains providers or skipped graphs");
  if (
    report.extensions &&
    (new Set(report.extensions.map((item) => item.id)).size !== report.extensions.length ||
      report.extensions.some((item) => !reasonMatchesState(item.state, item.reason)))
  )
    throw new BadRequestException("Invalid per-extension runtime state");
  return report;
}
