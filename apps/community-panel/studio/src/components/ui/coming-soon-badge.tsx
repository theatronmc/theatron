import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";

export function ComingSoonBadge({ className }: Readonly<{ className?: string }>) {
  const t = useTranslations("ComingSoon");
  return (
    <Badge className={className}>
      <span aria-hidden="true">{t("badge")}</span>
      <span className="sr-only">{t("badgeSrOnly")}</span>
    </Badge>
  );
}
