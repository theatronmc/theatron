import { RailNav } from "@/components/ui/sidebar-rail";
import { useTranslations } from "next-intl";
import { type RailStatus } from "@/lib/server-rail-status";
import { visibleStudioSections } from "@/lib/server-sections";
import { isSegmentComingSoon } from "@/lib/features";
import { RailLink } from "@/components/layouts/rail-link";

export function StudioRailBody({
  base,
  pathname,
  publishStatus,
  tourTarget,
}: Readonly<{
  base: string;
  pathname: string;
  publishStatus: RailStatus;
  tourTarget?: (segment: string) => string | undefined;
}>) {
  const t = useTranslations("DashboardSidebar");
  const sections = visibleStudioSections();
  return (
    <RailNav aria-label={t("studioSections")}>
      {sections.map((section) => {
        const href = `${base}/${section.segment}`;
        return (
          <RailLink
            key={section.segment}
            href={href}
            label={t(`sections.${section.labelKey}`)}
            icon={section.icon}
            active={pathname === href || pathname.startsWith(href + "/")}
            comingSoon={isSegmentComingSoon(section.segment)}
            status={section.segment === "publish" ? publishStatus : undefined}
            tourTarget={tourTarget?.(section.segment)}
          />
        );
      })}
    </RailNav>
  );
}
