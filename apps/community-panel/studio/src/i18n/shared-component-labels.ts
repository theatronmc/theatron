"use client";

import { useCallback, useMemo } from "react";
import { useTranslations } from "next-intl";
import type { FileExplorerLabels } from "@/components/ui/file-explorer";
import type { FleetTab } from "@/components/ui/fleet-model";
import type { FleetServerCardLabels, FleetStatLabels, FleetToolbarLabels } from "@/components/ui/fleet-dashboard";
import type { LinkStatusLabels } from "@/components/ui/link-status";
import type { ServerLinkStatus } from "@apeyron-engineering/shared-types";

/**
 * The shared components hold no catalog: their `labels` props take the words as data, English by
 * default. These hooks hand them the reader's Interface Language from the `Shared*` namespaces
 * (the launcher does the same from its own catalog), so one component reads right in both clients.
 */

/** A link status as a word in the reader's Interface Language. */
export function useLinkStatusLabel(): (status: ServerLinkStatus) => string {
  const t = useTranslations("LinkStatus");
  return useCallback(
    (status) => {
      switch (status) {
        case "online":
          return t("online");
        case "offline":
          return t("offline");
        case "never-connected":
          return t("neverConnected");
      }
    },
    [t],
  );
}

/** The fleet home's stat tiles, toolbar, filter tabs and server card. */
export function useFleetLabels() {
  const t = useTranslations("SharedFleet");
  const tStatus = useTranslations("LinkStatus");
  const statusLabel = useLinkStatusLabel();
  return useMemo(() => {
    const linkStatus: LinkStatusLabels = {
      status: {
        online: statusLabel("online"),
        offline: statusLabel("offline"),
        "never-connected": statusLabel("never-connected"),
      },
      justNow: tStatus("justNow"),
      minutesAgo: (count) => tStatus("minutesAgo", { count }),
      hoursAgo: (count) => tStatus("hoursAgo", { count }),
      daysAgo: (count) => tStatus("daysAgo", { count }),
    };
    const stats: FleetStatLabels = {
      playersOnline: t("playersOnline"),
      serverOnline: t("serverOnline"),
      averageTps: t("averageTps"),
      busiest: t("busiest"),
    };
    const toolbar: FleetToolbarLabels = {
      title: t("title"),
      serverCount: (count) => t("serverCount", { count }),
      onlineCount: (count) => t("onlineCount", { count }),
      refresh: t("refresh"),
    };
    const card: FleetServerCardLabels = {
      deactivated: t("deactivated"),
      players: t("players"),
      since: t("since"),
      seen: t("seen"),
      never: t("never"),
      linkStatus,
    };
    const filters: Record<FleetTab, string> = {
      all: t("filterAll"),
      online: linkStatus.status.online,
      offline: linkStatus.status.offline,
      "never-connected": linkStatus.status["never-connected"],
      deactivated: t("filterDeactivated"),
    };
    return { stats, toolbar, card, filters };
  }, [t, tStatus, statusLabel]);
}

/**
 * The file explorer's headings, buttons and states.
 *
 * @public
 */
export function useExplorerLabels(): FileExplorerLabels {
  const t = useTranslations("SharedExplorer");
  return useMemo(
    () => ({
      region: t("region"),
      title: t("title"),
      refresh: t("refresh"),
      showFolder: t("showFolder"),
      folders: t("folders"),
      folderPath: t("folderPath"),
      folderContents: t("folderContents"),
      name: t("name"),
      size: t("size"),
      modified: t("modified"),
      loading: t("loading"),
      emptyFolder: t("emptyFolder"),
      partialWithReveal: t("partialWithReveal"),
      partial: t("partial"),
      selectionDetails: t("selectionDetails"),
      openFile: t("openFile"),
      showInFolder: t("showInFolder"),
      itemsSelectFile: (count) => t("itemsSelectFile", { count }),
      folderNotAvailable: t("folderNotAvailable"),
      fileNotAvailable: t("fileNotAvailable"),
      tree: {
        loading: t("loading"),
        noFolders: t("noFolders"),
        tryAgain: t("tryAgain"),
      },
    }),
    [t],
  );
}
