import type { PublicationReviewAdvisory } from "@apeyron-engineering/shared-types";
import type { ExtensionInstallationView } from "@apeyron-engineering/shared-types/extensions";
import type { PublicationReviewT } from "./publication-review-status";

export interface PublicationAdvisoryNotice {
  key: string;
  title: string;
  message: string;
  tone: "muted";
}

export function publicationAdvisoryNotices(
  advisories: PublicationReviewAdvisory[],
  t: PublicationReviewT,
): PublicationAdvisoryNotice[] {
  return advisories.map((advisory, index) => ({
    key: `${advisory.code}:${advisory.path}:${index}`,
    title:
      advisory.code === "review.region-duplicate-effect"
        ? t("notices.duplicateEffect.title")
        : t("notices.checkRecommended.title"),
    message: advisory.message,
    tone: "muted",
  }));
}

/** Extension code loaded by the server changes only at restart. */
export function extensionRestartNotice(installation: ExtensionInstallationView | undefined, t: PublicationReviewT) {
  const reported = installation?.runtime.report?.state === "restart_required";
  if (installation?.runtime.state !== "restart_required" && !reported) return null;
  return {
    key: "extensions:restart-required",
    title: t("notices.restartFirst.title"),
    message: t("notices.restartFirst.message"),
    tone: "destructive" as const,
    location: undefined,
  };
}
