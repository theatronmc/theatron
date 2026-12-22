import { BadRequestException } from "@nestjs/common";
import { z } from "zod";
import {
  canonicalExtensionJson,
  extensionDigest,
  LOCAL_EXTENSION_LIMITS,
  LOCAL_EXTENSION_REFUSED_REASONS,
  validateExtensionManifest,
  type ExtensionManifest,
  type LocalExtensionSync,
} from "@apeyron-engineering/shared-types/extensions";
import {
  extensionBlockedReason,
  extensionId,
  providerIssues,
  reasonMatchesState,
  sha256,
  skippedGraphs,
} from "./runtime-report.schema.ts";

const loaded = z.strictObject({
  id: extensionId,
  state: z.enum(["active", "blocked"]),
  reason: extensionBlockedReason.optional(),
  // Shape only here: the standard validator below decides what a manifest is.
  manifest: z.record(z.string(), z.unknown()),
  manifestSha256: sha256,
  artifactSha256: sha256,
  providerIssues: providerIssues(LOCAL_EXTENSION_LIMITS.providerIssues).optional(),
  skippedGraphs: skippedGraphs.optional(),
});

const refused = z.strictObject({
  id: extensionId,
  state: z.literal("refused"),
  reason: z.enum(LOCAL_EXTENSION_REFUSED_REASONS),
});

export const localExtensionSyncSchema = z.strictObject({
  protocol: z.literal(1),
  sessionId: z.uuid().regex(/^[a-f0-9-]+$/),
  extensions: z.array(z.union([loaded, refused])).max(LOCAL_EXTENSION_LIMITS.extensions),
});

const invalid = (message: string) => new BadRequestException(`Invalid local extension report: ${message}`);

/**
 * Everything a server reports about its local folder is untrusted: the shape is strict and bounded, each manifest must
 * pass the standard validator within its canonical byte limit, and the digest the server claims must be the digest of
 * the manifest it sent. Any failure refuses the whole body.
 */
export function parseLocalExtensionSync(input: unknown): LocalExtensionSync {
  const parsed = localExtensionSyncSchema.safeParse(input);
  if (!parsed.success) throw invalid("malformed body");
  const report = parsed.data;
  const ids = report.extensions.map((row) => row.id);
  if (new Set(ids).size !== ids.length) throw invalid("duplicate extension");
  let total = 0;
  for (const row of report.extensions) {
    if (row.state === "refused") continue;
    if (!reasonMatchesState(row.state, row.reason)) throw invalid(`${row.id} state and reason disagree`);
    if (row.state === "active" && row.providerIssues) throw invalid(`${row.id} runs and cannot be blocked`);
    let canonical: string;
    try {
      canonical = canonicalExtensionJson(row.manifest);
    } catch {
      throw invalid(`${row.id} manifest is not canonical JSON`);
    }
    const bytes = new TextEncoder().encode(canonical).length;
    total += bytes;
    if (bytes > LOCAL_EXTENSION_LIMITS.manifestBytes || total > LOCAL_EXTENSION_LIMITS.manifestTotalBytes)
      throw invalid(`${row.id} manifest is too large`);
    if (!validateExtensionManifest(row.manifest).valid) throw invalid(`${row.id} manifest is not valid`);
    if ((row.manifest as ExtensionManifest).id !== row.id) throw invalid(`${row.id} manifest names another extension`);
    if (extensionDigest(row.manifest) !== row.manifestSha256) throw invalid(`${row.id} manifest digest does not match`);
  }
  return report as LocalExtensionSync;
}
