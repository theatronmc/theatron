"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";
import { providePorts } from "@/features/authoring-kernel/public";
import { NpcPointMovementControls } from "@/features/studio-world/components/npcs/npc-point-movement-controls";
import { RegionModuleConfig } from "./region-module-config";
import { WorldMapPointPicker } from "./world-map-point-picker";

const NpcOrientationPreview = dynamic(
  () =>
    import("@/features/studio-world/components/npcs/npc-orientation-preview").then(
      (module) => module.NpcOrientationPreview,
    ),
  { ssr: false, loading: () => <Skeleton className="h-48 w-full" /> },
);

export const StudioWorldPortsProvider = providePorts({
  pointPicker: WorldMapPointPicker,
  regionModuleConfig: RegionModuleConfig,
  npcOrientationPreview: NpcOrientationPreview,
  npcPointMovementControls: NpcPointMovementControls,
});
