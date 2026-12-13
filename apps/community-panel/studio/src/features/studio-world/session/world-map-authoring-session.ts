import { createStore, type StoreApi } from "zustand/vanilla";
import type { AuthoringSaveUnit } from "@/features/studio-world/composition/codec";
import type { WorldMap } from "@/features/authoring-kernel/world-model/domain/model";

export type WorldMapAuthoringLifecycle =
  | "initial"
  | "clean"
  | "dirty"
  | "saving"
  | "conflicted"
  | "load-error"
  | "save-error";

export interface WorldMapSaveCapture {
  readonly id: number;
  readonly scopeKey: string;
  readonly baselineRevision: string;
  readonly draft: WorldMap;
  readonly unit: AuthoringSaveUnit;
  readonly previousLifecycle: WorldMapAuthoringLifecycle;
}

type DraftUpdate = WorldMap | ((draft: WorldMap) => WorldMap);

export interface WorldMapAuthoringSessionState {
  scopeKey: string;
  baseline: WorldMap | null;
  baselineRevision: string | null;
  draft: WorldMap | null;
  undoStack: WorldMap[];
  redoStack: WorldMap[];
  lifecycle: WorldMapAuthoringLifecycle;
  acceptRemote: (map: WorldMap, revision: string, scopeKey?: string) => void;
  apply: (update: DraftUpdate, recordHistory?: boolean) => void;
  undo: () => void;
  redo: () => void;
  beginSave: (
    unit: AuthoringSaveUnit,
    explicitDraft?: WorldMap,
  ) => WorldMapSaveCapture | null;
  saveSucceeded: (
    capture: WorldMapSaveCapture,
    acceptedRevision?: string,
  ) => void;
  saveFailed: (capture: WorldMapSaveCapture) => void;
  cancelSave: (capture: WorldMapSaveCapture) => void;
  conflict: (capture: WorldMapSaveCapture) => void;
  reload: (map: WorldMap, revision: string, scopeKey?: string) => void;
  loadFailed: () => void;
}

export type WorldMapAuthoringSessionStore =
  StoreApi<WorldMapAuthoringSessionState>;

export function isWorldMapSessionDirty(
  state: Pick<WorldMapAuthoringSessionState, "baseline" | "draft">,
): boolean {
  return state.baseline !== null && state.draft !== state.baseline;
}

function semanticallyEqualMap(left: WorldMap, right: WorldMap): boolean {
  return left === right || JSON.stringify(left) === JSON.stringify(right);
}

function lifecycleFor(
  draft: WorldMap,
  baseline: WorldMap,
): WorldMapAuthoringLifecycle {
  return draft === baseline ? "clean" : "dirty";
}

function lifecycleAfterEdit(
  current: WorldMapAuthoringLifecycle,
  draft: WorldMap,
  baseline: WorldMap,
): WorldMapAuthoringLifecycle {
  if (current === "saving" || current === "conflicted") return current;
  return lifecycleFor(draft, baseline);
}

export function createWorldMapAuthoringSession(input: {
  key: string;
  historyLimit: number;
}): WorldMapAuthoringSessionStore {
  const historyLimit = Math.max(0, Math.floor(input.historyLimit));
  let nextSaveId = 1;
  let activeSaveId: number | null = null;

  return createStore<WorldMapAuthoringSessionState>((set, get) => {
    const replace = (map: WorldMap, revision: string, scopeKey: string) => {
      activeSaveId = null;
      set({
        scopeKey,
        baseline: map,
        baselineRevision: revision,
        draft: map,
        undoStack: [],
        redoStack: [],
        lifecycle: "clean",
      });
    };

    return {
      scopeKey: input.key,
      baseline: null,
      baselineRevision: null,
      draft: null,
      undoStack: [],
      redoStack: [],
      lifecycle: "initial",

      acceptRemote: (map, revision, scopeKey = get().scopeKey) => {
        const current = get();
        if (scopeKey !== current.scopeKey) {
          replace(map, revision, scopeKey);
          return;
        }
        if (
          current.lifecycle !== "initial" &&
          current.lifecycle !== "clean" &&
          current.lifecycle !== "load-error"
        ) {
          return;
        }
        if (current.baseline && semanticallyEqualMap(current.baseline, map)) {
          if (current.baselineRevision !== revision) {
            set({ baselineRevision: revision });
          }
          return;
        }
        replace(map, revision, scopeKey);
      },

      apply: (update, recordHistory = true) => {
        const current = get();
        if (!current.draft || !current.baseline) return;
        const nextDraft =
          typeof update === "function" ? update(current.draft) : update;
        if (nextDraft === current.draft) return;
        const nextUndo = recordHistory
          ? [...current.undoStack, current.draft]
          : current.undoStack;
        set({
          draft: nextDraft,
          undoStack: historyLimit === 0 ? [] : nextUndo.slice(-historyLimit),
          redoStack: recordHistory ? [] : current.redoStack,
          lifecycle: lifecycleAfterEdit(
            current.lifecycle,
            nextDraft,
            current.baseline,
          ),
        });
      },

      undo: () => {
        const current = get();
        if (!current.draft || !current.baseline) return;
        const previous = current.undoStack.at(-1);
        if (!previous) return;
        set({
          draft: previous,
          undoStack: current.undoStack.slice(0, -1),
          redoStack: [current.draft, ...current.redoStack].slice(
            0,
            historyLimit,
          ),
          lifecycle: lifecycleAfterEdit(
            current.lifecycle,
            previous,
            current.baseline,
          ),
        });
      },

      redo: () => {
        const current = get();
        if (!current.draft || !current.baseline) return;
        const next = current.redoStack[0];
        if (!next) return;
        const nextUndo = [...current.undoStack, current.draft];
        set({
          draft: next,
          undoStack: historyLimit === 0 ? [] : nextUndo.slice(-historyLimit),
          redoStack: current.redoStack.slice(1),
          lifecycle: lifecycleAfterEdit(
            current.lifecycle,
            next,
            current.baseline,
          ),
        });
      },

      beginSave: (unit, explicitDraft) => {
        const current = get();
        if (
          !(explicitDraft ?? current.draft) ||
          !current.baselineRevision ||
          (!explicitDraft &&
            current.lifecycle !== "dirty" &&
            current.lifecycle !== "save-error" &&
            current.lifecycle !== "conflicted") ||
          current.lifecycle === "saving"
        ) {
          return null;
        }
        const capture: WorldMapSaveCapture = {
          id: nextSaveId++,
          scopeKey: current.scopeKey,
          baselineRevision: current.baselineRevision,
          draft: explicitDraft ?? current.draft!,
          unit,
          previousLifecycle: current.lifecycle,
        };
        activeSaveId = capture.id;
        set({ lifecycle: "saving" });
        return capture;
      },

      saveSucceeded: (capture, acceptedRevision = capture.baselineRevision) => {
        const current = get();
        if (
          activeSaveId !== capture.id ||
          current.scopeKey !== capture.scopeKey
        ) {
          return;
        }
        activeSaveId = null;
        const currentDraft = current.draft ?? capture.draft;
        const acceptedBaseline = semanticallyEqualMap(
          currentDraft,
          capture.draft,
        )
          ? currentDraft
          : capture.draft;
        set({
          baseline: acceptedBaseline,
          baselineRevision: acceptedRevision,
          draft: currentDraft,
          lifecycle: lifecycleFor(currentDraft, acceptedBaseline),
        });
      },

      saveFailed: (capture) => {
        if (
          activeSaveId !== capture.id ||
          get().scopeKey !== capture.scopeKey
        ) {
          return;
        }
        activeSaveId = null;
        set({ lifecycle: "save-error" });
      },

      cancelSave: (capture) => {
        if (
          activeSaveId !== capture.id ||
          get().scopeKey !== capture.scopeKey
        ) {
          return;
        }
        activeSaveId = null;
        set({ lifecycle: capture.previousLifecycle });
      },

      conflict: (capture) => {
        if (
          activeSaveId !== capture.id ||
          get().scopeKey !== capture.scopeKey
        ) {
          return;
        }
        activeSaveId = null;
        set({ lifecycle: "conflicted" });
      },

      reload: (map, revision, scopeKey = get().scopeKey) => {
        replace(map, revision, scopeKey);
      },

      loadFailed: () => {
        const current = get();
        if (
          current.lifecycle === "initial" ||
          current.lifecycle === "load-error"
        ) {
          set({ lifecycle: "load-error" });
        }
      },
    };
  });
}
