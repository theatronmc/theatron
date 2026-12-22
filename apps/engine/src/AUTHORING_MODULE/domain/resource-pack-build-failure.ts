import type { ResourcePackDiagnostic } from "@apeyron-engineering/shared-types";

/** A built pack above the plan's `resource-pack.max-bytes` (Sprint 148): the same bytes fail the same way. */
export const PLAN_SIZE_FAILURE = "resource-pack.plan-size";

/** What a tenant reads about a pack that failed for a reason other than its plan. */
export const GENERIC_BUILD_FAILURE_MESSAGE =
  "Resource pack build failed. Publish again; if it keeps happening, contact support.";

interface FailedBuildView {
  status: string;
  failureCode: string | null;
  attemptCount: number;
  maxAttempts: number;
}

/**
 * Whether a failed build can still be retried by its tenant: a plan-size failure never can, any
 * other until its attempts are spent. Deliveries wait on a retryable build and fail with one that
 * is not — the worker, the reconciler's sweep and the retry routes all apply this one rule.
 */
export function buildRetryable(build: FailedBuildView): boolean {
  return build.status === "failed" && build.failureCode !== PLAN_SIZE_FAILURE && build.attemptCount < build.maxAttempts;
}

/** A build that failed for good: nothing but a new publication (or a new plan) builds that pack. */
export function buildFailedForGood(build: FailedBuildView | null | undefined): boolean {
  return build?.status === "failed" && !buildRetryable(build);
}

/** The words a tenant reads: the plan limit's own message, a plain sentence for anything internal. */
export function buildFailureMessage(build: {
  failureCode: string | null;
  diagnostics: ResourcePackDiagnostic[];
}): string {
  return build.failureCode === PLAN_SIZE_FAILURE && build.diagnostics[0]?.message
    ? build.diagnostics[0].message
    : GENERIC_BUILD_FAILURE_MESSAGE;
}
