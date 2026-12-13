import { RailNav, RailBack } from "@/components/ui/sidebar-rail";
import { useTranslations } from "next-intl";
import Link from "@/components/navigation/guarded-link";
import { useSound } from "@/components/ui/sound";
import { useServerPublicationState } from "@/hooks/use-server-publication-state";
import { publishRailStatus, serverSectionRailStatus } from "@/lib/server-rail-status";
import { visibleSectionGroups } from "@/lib/server-sections";
import { isSegmentComingSoon } from "@/lib/features";
import { RailLink } from "@/components/layouts/rail-link";
import type { SidebarSlots } from "./sidebar-slots";
import { useRailStatusCopy } from "./use-rail-status-copy";
import { StudioRailBody } from "./studio-rail-body";

export function ServerRail({
  serverId,
  pathname,
  studioTourTarget,
  operations,
}: {
  serverId: string;
  pathname: string;
  operations?: SidebarSlots["operations"];
  studioTourTarget: SidebarSlots["studioTourTarget"];
}) {
  const { play } = useSound();
  const t = useTranslations("DashboardSidebar");
  const publication = useServerPublicationState(serverId);
  const statusCopy = useRailStatusCopy();
  const base = `/workspace/servers/${serverId}`;
  const groups = visibleSectionGroups({ operations });
  // Studio is the one canonical public prefix the rail needs in addition to active-link identity.
  const studioPrefix = `${base}/studio`;
  const inStudio =
    pathname === studioPrefix || pathname.startsWith(`${studioPrefix}/`);
  // Inside Studio the back arrow returns to the Map (the world section it was reached from),
  // not all the way out to the fleet.
  const backHref = inStudio ? `${base}/world` : "/workspace";
  const backLabel = inStudio ? t("backToWorld") : t("backToFleet");

  return (
    <>
      {/* The back arrow takes the logo's place — the way out of the current context, where the
          brand used to be. */}
      <RailBack asChild>
        <Link
          href={backHref}
          aria-label={backLabel}
          title={backLabel}
          onPointerEnter={() => play("hover")}
          onClick={() => play("click")}
        />
      </RailBack>

      {inStudio ? (
        <StudioRailBody
          base={base}
          pathname={pathname}
          publishStatus={publishRailStatus(publication, statusCopy)}
          tourTarget={studioTourTarget}
        />
      ) : (
        <RailNav aria-label={t("serverSections")}>
          {groups.map((group, gi) => (
            <div
              key={group.title}
              className="flex w-full flex-col items-center gap-1"
            >
              {gi > 0 && (
                <div
                  className="bg-border my-1.5 h-px w-12 shrink-0"
                  aria-hidden
                />
              )}
              {group.sections.map((section) => {
                const href = `${base}/${section.segment}`;
                return (
                  <RailLink
                    key={section.segment}
                    href={href}
                    label={t(`sections.${section.labelKey}`)}
                    icon={section.icon}
                    active={
                      pathname === href || pathname.startsWith(href + "/")
                    }
                    comingSoon={isSegmentComingSoon(section.segment)}
                    status={serverSectionRailStatus(section.segment, publication, statusCopy)}
                  />
                );
              })}
            </div>
          ))}
        </RailNav>
      )}
    </>
  );
}
