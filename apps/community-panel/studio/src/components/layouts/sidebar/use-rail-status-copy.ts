import { useTranslations } from "next-intl";
import { type RailStatusCopy } from "@/lib/server-rail-status";

/** The words a rail entry's status says, in the reader's Interface Language. */
export function useRailStatusCopy(): RailStatusCopy {
  const t = useTranslations("DashboardSidebar");
  const tRail = useTranslations("SharedRail");
  return {
    savedChanges: tRail("savedChanges"),
    publishBlocked: t("publishBlocked"),
    presentationChanges: t("presentationChanges"),
    publishing: t("publishing"),
    waitingForServer: t("waitingForServer"),
    restartNeeded: t("restartNeeded"),
    deliveryFailed: t("deliveryFailed"),
    changesToPublish: (count) => t("changesToPublish", { count }),
  };
}
