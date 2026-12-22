"use client";

import { OperatorWorldMap } from "./operator-world-map";
import { useAuthoringServer } from "@/features/authoring-kernel/public";

export function WorldMapScreen({ initialWorldKey }: Readonly<{ initialWorldKey?: string | null }>) {
  const { serverId } = useAuthoringServer();
  return <OperatorWorldMap serverId={serverId} initialWorldKey={initialWorldKey} />;
}
