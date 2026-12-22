"use client";

import { Suspense } from "react";
import { LivePlayersScreen } from "@/features/servers/public";
import { PlayerDetailsSheet } from "@/features/studio-world/public";

/** Compose the live players feature with Studio World's player detail sheet. */
export function ServerPlayersContent({ serverId }: Readonly<{ serverId: string }>) {
  return (
    <Suspense>
      <LivePlayersScreen serverId={serverId} PlayerSheet={PlayerDetailsSheet} />
    </Suspense>
  );
}
