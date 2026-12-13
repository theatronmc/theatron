"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";

function WorldLoading() {
  return <Skeleton className="min-h-0 min-w-0 flex-1 rounded-none" />;
}

export const StudioServerScreen = dynamic(
  () => import("./studio-server-screen").then((module) => module.StudioServerScreen),
  { loading: WorldLoading },
);

export const WorldMapScreen = dynamic(
  () => import("./world-map/world-map-screen").then((module) => module.WorldMapScreen),
  { loading: WorldLoading },
);

export const NpcRosterScreen = dynamic(
  () => import("./npcs/npc-roster-screen").then((module) => module.NpcRosterScreen),
  { loading: WorldLoading },
);
