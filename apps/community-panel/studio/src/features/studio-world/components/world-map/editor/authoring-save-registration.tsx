import { memo, useCallback, type MutableRefObject } from "react";
import { useServerSave } from "@/components/navigation/server-save-guard";
import { EMPTY_MAP } from "@/features/authoring-kernel/public";
import { type useAuthoringWorldMap } from "@/features/studio-world/session/use-world-map-authoring";
import {
  useWorldMapAuthoringSession,
  useWorldMapAuthoringSessionStore,
} from "@/features/studio-world/session/world-map-session-provider";
import { validAuthoringMap } from "@/features/studio-world/components/world-map/editor/editor-model";

export async function saveMapWithNpcProfiles(
  handles: string[],
  saveMap: () => Promise<void>,
  saveProfile: (handle: string) => Promise<void>,
) {
  await saveMap();
  for (const handle of handles) await saveProfile(handle);
}

export const AuthoringSaveRegistration = memo(function AuthoringSaveRegistration({
  engine,
  dirtyNpcProfilesRef,
}: {
  engine: ReturnType<typeof useAuthoringWorldMap>;
  dirtyNpcProfilesRef: MutableRefObject<Set<string>>;
}) {
  const store = useWorldMapAuthoringSessionStore();
  const canSave = useWorldMapAuthoringSession((state) => validAuthoringMap(state.draft));
  const save = useCallback(async () => {
    const map = store.getState().draft ?? EMPTY_MAP;
    const npcPages = [
      ...new Set(
        [...dirtyNpcProfilesRef.current].flatMap((markerId) => {
          const componentId = map.markers.find((marker) => marker.id === markerId)?.npcPage?.componentId;
          return componentId ? [componentId] : [];
        }),
      ),
    ];
    await saveMapWithNpcProfiles(
      npcPages,
      () => engine.save(map),
      (componentId) => engine.saveUnit({ type: "npc-page", componentId }, map),
    );
    dirtyNpcProfilesRef.current.clear();
  }, [dirtyNpcProfilesRef, engine, store]);
  useServerSave({
    publicationScope: ["studio:world", "studio:npcs"],
    dirty: engine.dirty,
    saving: engine.saving,
    canSave,
    onSave: save,
    onConflictReload: engine.reloadUnit,
  });
  return null;
});
