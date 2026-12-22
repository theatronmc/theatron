import type { ResourcePackDiagnostic } from "@apeyron-engineering/shared-types";

export const PLAN_SIZE_FAILURE = "resource-pack.plan-size";

export const GENERIC_BUILD_FAILURE_MESSAGE =
  "Resource pack build failed. Publish again; if it keeps happening, contact support.";

interface FailedBuildView {
  status: string;
  failureCode: string | null;
  attemptCount: number;
  maxAttempts: number;
}

export function buildRetryable(build: FailedBuildView): boolean {
  return build.status === "failed" && build.failureCode !== PLAN_SIZE_FAILURE && build.attemptCount < build.maxAttempts;
}

export function buildFailedForGood(build: FailedBuildView | null | undefined): boolean {
  return build?.status === "failed" && !buildRetryable(build);
}

export function buildFailureMessage(build: {
  failureCode: string | null;
  diagnostics: ResourcePackDiagnostic[];
}): string {
  return build.failureCode === PLAN_SIZE_FAILURE && build.diagnostics[0]?.message
    ? build.diagnostics[0].message
    : GENERIC_BUILD_FAILURE_MESSAGE;
}
