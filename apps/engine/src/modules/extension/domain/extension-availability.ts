import {
  EXTENSION_AVAILABILITY_CODES,
  type ExtensionAvailabilityCode,
  type ExtensionDependencyLock,
  type ExtensionDiagnostic,
  type ExtensionOrigin,
  type ExtensionProviderIssue,
  type ExtensionRuntimeObservation,
} from "@apeyron-engineering/shared-types/extensions";
import type { ServerLocalExtension } from "engine/modules/extension/database/entities/server-local-extension.entity.ts";

/** An extension whose entries a graph cannot use on this server, per the server's latest reports. */
export interface UnavailableExtension {
  extensionId: string;
  origin: ExtensionOrigin;
  code: ExtensionAvailabilityCode;
  reason: string | null;
  providerIssues: ExtensionProviderIssue[];
}

/**
 * First-party extensions the latest observation of `lock` reports blocked. A report for another lock says nothing
 * about this one. A report without per-extension states still names the extensions its provider issues block.
 */
export function blockedFirstParty(
  lock: ExtensionDependencyLock | null,
  lockDigest: string | null,
  report: ExtensionRuntimeObservation | null,
): Map<string, UnavailableExtension> {
  const blocked = new Map<string, UnavailableExtension>();
  if (!lock || !report || report.lockDigest !== lockDigest) return blocked;
  const extensionOf = new Map(lock.releases.map((pin) => [pin.releaseId, pin.extensionId]));
  const issues = new Map<string, ExtensionProviderIssue[]>();
  for (const { releaseId, ...issue } of report.providerIssues ?? []) {
    const id = extensionOf.get(releaseId);
    if (id) issues.set(id, [...(issues.get(id) ?? []), issue]);
  }
  const block = (extensionId: string, reason: string | null) =>
    blocked.set(extensionId, {
      extensionId,
      origin: "first-party",
      code: EXTENSION_AVAILABILITY_CODES.blocked,
      reason,
      providerIssues: issues.get(extensionId) ?? [],
    });
  for (const state of report.extensions ?? [])
    if (state.origin === "first-party" && state.state === "blocked") block(state.id, state.reason ?? null);
  for (const [id, found] of issues)
    if (!blocked.has(id))
      block(id, found.some((issue) => issue.state === "missing") ? "provider_missing" : "provider_incompatible");
  return blocked;
}

/** What each state of a stored local extension means for a graph that uses it. */
const LOCAL_STATES: Record<
  Exclude<ServerLocalExtension["state"], "active">,
  { code: ExtensionAvailabilityCode; explain: (id: string, reason: string | null) => string }
> = {
  blocked: {
    code: EXTENSION_AVAILABILITY_CODES.blocked,
    explain: (id, reason) => `The extension ${id} is blocked on the server (${reason}).`,
  },
  refused: {
    code: EXTENSION_AVAILABILITY_CODES.refused,
    explain: (id, reason) => `The server refused to load the extension ${id} (${reason}).`,
  },
  missing: {
    code: EXTENSION_AVAILABILITY_CODES.missing,
    explain: (id) => `The extension ${id} is no longer on the server.`,
  },
};

export function unavailableLocal(row: ServerLocalExtension): UnavailableExtension | null {
  if (row.state === "active") return null;
  return {
    extensionId: row.extensionId,
    origin: "local",
    code: LOCAL_STATES[row.state].code,
    reason: row.reason,
    providerIssues: row.details.providerIssues ?? [],
  };
}

function explain(problem: UnavailableExtension, provider?: ExtensionProviderIssue) {
  const id = problem.extensionId;
  if (problem.code === EXTENSION_AVAILABILITY_CODES.blocked && provider) {
    if (provider.state === "missing") {
      const needs = provider.required ? ` (needs ${provider.required})` : "";
      return `The extension ${id} is blocked: the plugin ${provider.plugin} is missing${needs}.`;
    }
    return `The extension ${id} is blocked: the plugin ${provider.plugin} ${provider.foundVersion ?? ""} is outside ${provider.required ?? "the declared range"}.`;
  }
  return Object.values(LOCAL_STATES)
    .find((state) => state.code === problem.code)!
    .explain(id, problem.reason);
}

/** A Flow Check problem for a node whose entry belongs to an extension the server cannot run. */
export function availabilityDiagnostic(
  problem: UnavailableExtension,
  entryId: string,
  path: string,
): ExtensionDiagnostic {
  const provider =
    problem.providerIssues.find((issue) => `provider_${issue.state}` === problem.reason) ?? problem.providerIssues[0];
  return {
    code: problem.code,
    path,
    message: explain(problem, provider),
    details: {
      entryId,
      extensionId: problem.extensionId,
      origin: problem.origin,
      ...(problem.reason && { reason: problem.reason }),
      ...(provider && {
        provider: provider.plugin,
        providerState: provider.state,
        ...(provider.foundVersion && { foundVersion: provider.foundVersion }),
        ...(provider.required && { required: provider.required }),
      }),
    },
  };
}
