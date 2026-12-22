import { useEffect, useState } from "react";
import type { MapViewportView } from "@apeyron-engineering/shared-types";

/** Retain the last ready viewport while the next request settles in the same server, world and connection. */
export function useReadyMapViewport(
  serverId: string,
  worldKey: string | null,
  liveConnectionToken: string | null,
  response: MapViewportView | undefined,
) {
  const scope =
    worldKey !== null && liveConnectionToken ? JSON.stringify([serverId, worldKey, liveConnectionToken]) : null;
  const [ready, setReady] = useState<{ scope: string; view: MapViewportView } | null>(null);

  useEffect(() => {
    setReady((current) => (current !== null && current.scope === scope ? current : null));
  }, [scope]);

  useEffect(() => {
    if (scope && response?.status === "ready" && (response.manifest?.worldKey ?? null) === worldKey) {
      setReady({ scope, view: response });
    }
  }, [response, scope, worldKey]);

  return ready !== null && ready.scope === scope ? ready.view : null;
}
