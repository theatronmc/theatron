"use client";

import { useTranslations } from "next-intl";
import { SectionErrorBoundary } from "@/components/errors/section-error-boundary";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { isWorldMapSessionDirty } from "@/features/studio-world/session/world-map-authoring-session";
import { useAuthoringWorldMap } from "@/features/studio-world/session/use-world-map-authoring";
import { useServerWorldSelection } from "@/features/studio-world/navigation/use-server-world-selection";
import { WorldMapAuthoringSessionProvider, useWorldMapAuthoringSession } from "@/features/studio-world/session/world-map-session-provider";
import { worldMapResourceAvailabilityFromComposition } from "@/features/studio-world/composition/codec";
import {
  useCompositionAuthoringSnapshot,
  useServerComposition,
  useServerWorldCatalog,
  type WorldMapUrlState,
} from "@/features/authoring-kernel/public";
import { WorldMapViewportProvider } from "./world-map-viewport-controller";
import { AuthoringSaveRegistration } from "./editor/authoring-save-registration";
import { WorldMapWorkspace } from "./editor/world-map-workspace";
import type { Selection } from "./editor/editor-model";
import { useWorldMapNavigation } from "@/features/studio-world/navigation/use-world-map-navigation";
import { canonicalStudioPath } from "@/lib/studio-route-contract";

interface AuthoringWorldMapProps {
  serverId: string;
  initialUrlState?: WorldMapUrlState;
}

const EMPTY_URL_STATE: WorldMapUrlState = {
  world: null,
  selection: null,
  panel: null,
  camera: null,
};

export function AuthoringWorldMap(props: AuthoringWorldMapProps) {
  const { serverId, initialUrlState = EMPTY_URL_STATE } = props;
  return (
    <WorldMapViewportProvider>
      <WorldMapAuthoringSessionProvider
        scopeKey={`${serverId}:${initialUrlState.world ?? "world"}:authoring`}
      >
        <AuthoringWorldMapController
          serverId={serverId}
          initialUrlState={initialUrlState}
        />
      </WorldMapAuthoringSessionProvider>
    </WorldMapViewportProvider>
  );
}

export function AuthoringWorldMapController(props: AuthoringWorldMapProps) {
  const { serverId, initialUrlState = EMPTY_URL_STATE } = props;
  const t = useTranslations("MapEditor");
  const worldCatalogQuery = useServerWorldCatalog(serverId);
  const worlds = worldCatalogQuery.data?.worlds ?? [];
  const worldKeys = useMemo(
    () => worlds.map((world) => world.worldKey),
    [worlds],
  );
  const compositionQuery = useServerComposition(serverId);
  const compositionSnapshotQuery = useCompositionAuthoringSnapshot(
    compositionQuery.data?.id,
  );
  const sessionScopeKey = useWorldMapAuthoringSession((state) => state.scopeKey);
  const sessionDraft = useWorldMapAuthoringSession((state) => state.draft);
  const sessionDirty = useWorldMapAuthoringSession(isWorldMapSessionDirty);
  const sessionWorldKey = useMemo(() => {
    const prefix = `${serverId}:`;
    const suffix = ":authoring";
    return sessionScopeKey.startsWith(prefix) && sessionScopeKey.endsWith(suffix)
      ? sessionScopeKey.slice(prefix.length, -suffix.length)
      : null;
  }, [serverId, sessionScopeKey]);
  const aggregateResources = useMemo(
    () =>
      compositionSnapshotQuery.data
        ? worldMapResourceAvailabilityFromComposition(
            compositionSnapshotQuery.data,
            worldKeys,
          )
        : null,
    [compositionSnapshotQuery.data, worldKeys],
  );
  const draftResources = useMemo(
    () =>
      sessionDraft && sessionWorldKey
        ? {
            worldKey: sessionWorldKey,
            markerIds: sessionDraft.markers.map((marker) => marker.id),
            regionIds: sessionDraft.zones.map((zone) => zone.id),
          }
        : null,
    [sessionDraft, sessionWorldKey],
  );
  const resources = useMemo(() => {
    if (!aggregateResources) return draftResources ? [draftResources] : null;
    if (!draftResources) return aggregateResources;
    const includesDraftWorld = aggregateResources.some(
      ({ worldKey }) => worldKey === draftResources.worldKey,
    );
    const merged = aggregateResources.map((resource) =>
      resource.worldKey === draftResources.worldKey ? draftResources : resource,
    );
    return includesDraftWorld ? merged : [...merged, draftResources];
  }, [aggregateResources, draftResources]);
  const availableWorlds = useServerWorldSelection(
    serverId,
    worldCatalogQuery.data ? worlds : null,
    initialUrlState,
  );
  const navigation = useWorldMapNavigation({
    pathname: canonicalStudioPath(serverId, "map"),
    initialState: initialUrlState,
    worlds: availableWorlds,
    resources,
    dirty: sessionDirty,
  });
  const selectedWorldKey = navigation.state.world;
  const dirtyNpcProfilesRef = useRef(new Set<string>());
  useEffect(() => {
    dirtyNpcProfilesRef.current.clear();
  }, [serverId, selectedWorldKey]);
  const engine = useAuthoringWorldMap(
    serverId,
    selectedWorldKey ?? "world",
    worldKeys,
    { subscribeToDraft: false },
  );
  const { clearSelection, requestSelection } = navigation;
  const selection: Selection = navigation.state.selection?.type === "region"
    ? { type: "zone", id: navigation.state.selection.id }
    : navigation.state.selection;
  const selectResource = useCallback(
    (next: Selection) => {
      if (!next) {
        clearSelection();
        return;
      }
      requestSelection(
        next.type === "zone"
          ? { type: "region", id: next.id }
          : next,
      );
    },
    [clearSelection, requestSelection],
  );
  return (
    <>
      <AuthoringSaveRegistration engine={engine} dirtyNpcProfilesRef={dirtyNpcProfilesRef} />
      <SectionErrorBoundary name={t("editorName")}>
        <WorldMapWorkspace
          serverId={serverId}
          worldCatalogQuery={worldCatalogQuery}
          selectedWorldKey={selectedWorldKey}
          selectWorld={navigation.requestWorld}
          selection={selection}
          inspectorOpen={navigation.state.panel === "inspector"}
          onSelection={selectResource}
          pendingWorldNavigation={navigation.pendingNavigation}
          confirmWorldNavigation={navigation.confirmPendingNavigation}
          cancelWorldNavigation={navigation.cancelPendingNavigation}
          composition={{ kind: "authoring", engine, dirtyNpcProfilesRef }}
          openingCamera={initialUrlState.camera}
        />
      </SectionErrorBoundary>
    </>
  );
}
