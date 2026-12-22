import { useEffect, useRef, useState } from "react";
import { EMPTY_MAP } from "@/features/authoring-kernel/public";
import { useOptionalWorldMapAuthoringSessionStore } from "@/features/studio-world/session/world-map-session-provider";
import {
  ignoreMapUpdate,
  ignoreAction,
  EMPTY_UNRESOLVED,
  ignoreReassignment,
} from "@/features/studio-world/components/world-map/editor/editor-model";
import type { useMapToolState } from "@/features/studio-world/components/world-map/editor/use-map-tool-state";
import type { WorldMapWorkspaceProps } from "@/features/studio-world/components/world-map/editor/editor-model";
import type { useRenderControl } from "@/features/studio-world/components/world-map/editor/use-render-control";

export function useMapSession({
  viewport,
  composition,
  readOnly,
  setSelectedVertex,
  serverId,
  selectedWorldKey,
  selectedWorld,
  openingCamera,
}: Pick<ReturnType<typeof useMapToolState>, "viewport" | "readOnly" | "setSelectedVertex"> &
  Pick<WorldMapWorkspaceProps, "composition" | "serverId" | "selectedWorldKey" | "openingCamera"> &
  Pick<ReturnType<typeof useRenderControl>, "selectedWorld">) {
  const { setView, toWorld } = viewport;
  const authoringSessionStore = useOptionalWorldMapAuthoringSessionStore();

  const engine = composition.kind === "authoring" ? composition.engine : null;
  const map = composition.kind === "operator" ? (composition.map ?? EMPTY_MAP) : EMPTY_MAP;
  const patch = engine?.patch ?? ignoreMapUpdate;
  const replace = engine?.replace ?? ignoreMapUpdate;
  const undo = engine?.undo ?? ignoreAction;
  const redo = engine?.redo ?? ignoreAction;
  const dirty = engine?.dirty ?? false;
  const engineSaving = engine?.saving ?? false;
  const unresolvedPlacements = engine?.unresolvedPlacements ?? EMPTY_UNRESOLVED;
  const reassignPlacement = engine?.reassignPlacement ?? ignoreReassignment;
  const mapRef = useRef(map);
  if (readOnly) mapRef.current = map;

  useEffect(() => {
    if (!authoringSessionStore) return;
    mapRef.current = authoringSessionStore.getState().draft ?? EMPTY_MAP;
    return authoringSessionStore.subscribe((state) => {
      mapRef.current = state.draft ?? EMPTY_MAP;
    });
  }, [authoringSessionStore]);

  useEffect(() => {
    setSelectedVertex(null);
  }, [serverId, selectedWorldKey, setSelectedVertex]);

  const [framedWorldKey, setFramedWorldKey] = useState<string | null>(null);
  useEffect(() => {
    if (!selectedWorldKey || !selectedWorld || framedWorldKey === selectedWorldKey) return;
    const spawn =
      Number.isFinite(selectedWorld.spawnX) && Number.isFinite(selectedWorld.spawnZ)
        ? { cx: selectedWorld.spawnX!, cz: selectedWorld.spawnZ!, span: 512 }
        : null;
    const view = (framedWorldKey === null ? openingCamera : null) ?? spawn;
    if (!view) return;
    setFramedWorldKey(selectedWorldKey);
    setView(view);
  }, [framedWorldKey, openingCamera, selectedWorld, selectedWorldKey, setView]);

  return {
    setView,
    toWorld,
    authoringSessionStore,
    engine,
    map,
    patch,
    replace,
    undo,
    redo,
    dirty,
    engineSaving,
    unresolvedPlacements,
    reassignPlacement,
    mapRef,
    framedWorldKey,
  };
}
