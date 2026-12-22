import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";

/**
 * The "coming soon" pill shown beside a navigation entry whose feature is not yet available.
 * One component so the label reads identically in every nav (fleet feature cards, server
 * rail, mobile bottom bar). It is a plain neutral Badge: nothing about an unreleased feature
 * deserves a tone.
 *
 * The visible text is the short "Coming soon"; a longer `sr-only` phrase carries the actual meaning
 * to assistive tech, since the surrounding entries are non-interactive `<div>`s where
 * `aria-disabled` alone is not announced.
 */
export function ComingSoonBadge({ className }: Readonly<{ className?: string }>) {
  const t = useTranslations("ComingSoon");
  return (
    <Badge className={className}>
      <span aria-hidden="true">{t("badge")}</span>
      <span className="sr-only">{t("badgeSrOnly")}</span>
    </Badge>
  );
}
