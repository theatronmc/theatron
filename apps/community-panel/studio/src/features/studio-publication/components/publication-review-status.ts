import type { useTranslations } from "next-intl";

export type PublicationReviewT = ReturnType<typeof useTranslations<"PublicationReview">>;

export function publicationReviewStatusLabel({
  publishable,
  noGameplayChange,
  alreadyAccepted,
  t,
}: {
  publishable: boolean;
  noGameplayChange: boolean;
  alreadyAccepted: boolean;
  t: PublicationReviewT;
}): string {
  if (publishable) return t("statuses.ready");
  if (noGameplayChange || alreadyAccepted) return t("statuses.noChanges");
  return t("statuses.blocked");
}
/** Publish needs a fresh source hash. A delivery poll refreshes status without reviewing the draft. */
export function isPublicationReviewCurrent(
  review: { hasData: boolean; dataUpdatedAt: number; isFetching: boolean; isPolling: boolean },
  openedAt: number,
): boolean {
  return review.hasData && review.dataUpdatedAt >= openedAt && (!review.isFetching || review.isPolling);
}
