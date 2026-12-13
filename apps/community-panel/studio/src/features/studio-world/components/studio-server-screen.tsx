"use client";

import { AuthoringWorldMap } from "./world-map/authoring-world-map";
import type { WorldMapUrlState } from "@/features/authoring-kernel/public";

export function StudioServerScreen({
  serverId,
  initialUrlState,
}: {
  serverId: string;
  initialUrlState: WorldMapUrlState;
}) {
  return (
    <AuthoringWorldMap
      serverId={serverId}
      initialUrlState={initialUrlState}
    />
  );
}
