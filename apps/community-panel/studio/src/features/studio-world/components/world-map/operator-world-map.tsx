"use client";

import { useTranslations } from "next-intl";
import { SectionErrorBoundary } from "@/components/errors/section-error-boundary";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useServerNpcPositions, useServerPositions } from "@/features/studio-world/api/live-positions";
import { useServerWorldCatalog } from "@/features/authoring-kernel/public";
import { WorldMapViewportProvider } from "./world-map-viewport-controller";
import { WorldMapWorkspace } from "./editor/world-map-workspace";
import type { Selection } from "./editor/editor-model";
import { resolveServerWorldKey } from "@/features/studio-world/navigation/use-server-world-selection";
import { useOperatorWorldMap } from "@/features/studio-world/data/world-map-data";
import { canonicalOperationalWorldPath } from "@/lib/studio-route-contract";
import {
  WorldMapLivePresenceProvider,
  useWorldMapLivePresenceStore,
} from "./world-map-live-presence";

const allowWorldSelection = () => true;

export function OperatorWorldMap({
  serverId,
  initialWorldKey = null,
}: {
  serverId: string;
  initialWorldKey?: string | null;
}) {
  return (
    <WorldMapLivePresenceProvider key={serverId}>
      <OperatorLivePollUpdater serverId={serverId} />
      <OperatorWorldMapController
        serverId={serverId}
        initialWorldKey={initialWorldKey}
      />
    </WorldMapLivePresenceProvider>
  );
}

function OperatorLivePollUpdater({ serverId }: { serverId: string }) {
  const positions = useServerPositions(serverId);
  const npcPositions = useServerNpcPositions(serverId);
  const store = useWorldMapLivePresenceStore();
  useEffect(() => {
    store.setState({ players: positions.data?.players ?? [] });
  }, [positions.data?.players, store]);
  useEffect(() => {
    store.setState({ npcs: npcPositions.data?.npcs ?? [] });
  }, [npcPositions.data?.npcs, store]);
  return null;
}

function OperatorWorldMapController({
  serverId,
  initialWorldKey,
}: {
  serverId: string;
  initialWorldKey: string | null;
}) {
  const t = useTranslations("MapEditor");
  const router = useRouter();
  const worldCatalogQuery = useServerWorldCatalog(serverId);
  const worlds = worldCatalogQuery.data?.worlds ?? [];
  const urlWorldKey = useMemo(
    () => resolveServerWorldKey(worlds, initialWorldKey),
    [initialWorldKey, worlds],
  );
  const [selectedWorldKey, setSelectedWorldKey] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection>(null);
  useEffect(() => {
    setSelectedWorldKey(urlWorldKey);
    setSelection(null);
  }, [urlWorldKey]);
  useEffect(() => {
    if (
      !worldCatalogQuery.data ||
      initialWorldKey === null ||
      urlWorldKey === null ||
      initialWorldKey === urlWorldKey
    ) return;
    router.replace(
      `${canonicalOperationalWorldPath(serverId)}?world=${encodeURIComponent(urlWorldKey)}`,
    );
  }, [initialWorldKey, router, serverId, urlWorldKey, worldCatalogQuery.data]);
  const selectWorld = useCallback(
    (worldKey: string) => {
      if (!worlds.some((world) => world.worldKey === worldKey)) return;
      setSelection(null);
      setSelectedWorldKey(worldKey);
      router.push(
        `${canonicalOperationalWorldPath(serverId)}?world=${encodeURIComponent(worldKey)}`,
      );
    },
    [router, serverId, worlds],
  );
  const map = useOperatorWorldMap(
    serverId,
    selectedWorldKey ?? "world",
    worlds.length,
  );
  return (
    <WorldMapViewportProvider>
      <SectionErrorBoundary name={t("editorName")}>
        <WorldMapWorkspace
          serverId={serverId}
          worldCatalogQuery={worldCatalogQuery}
          selectedWorldKey={selectedWorldKey}
          selectWorld={selectWorld}
          selection={selection}
          inspectorOpen={false}
          onSelection={setSelection}
          pendingWorldNavigation={false}
          confirmWorldNavigation={allowWorldSelection}
          cancelWorldNavigation={allowWorldSelection}
          composition={{ kind: "operator", map }}
        />
      </SectionErrorBoundary>
    </WorldMapViewportProvider>
  );
}
