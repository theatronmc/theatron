"use client";

import {
  useCallback,
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ApiError } from "@/lib/api-client";
import {
  invalidatePublicationState,
  publicationScopesOf,
  type PublicationArea,
} from "@/lib/server-publication-state";

/**
 * THE SERVER SAVE GUARD — the registry behind the server action bar.
 *
 * A screen with unsaved edits registers its save state with `useServerSave`; the provider keeps it,
 * runs the shared save path (`saveWithFeedback`, then a refetch of the Publication Review) and guards
 * every way out of a dirty screen: `useServerNavigationGuard` for Links and buttons, the Navigation
 * API for browser history, `beforeunload` for the tab. The bar UI that reads this state lives with the
 * shell (`components/layouts/server-action-bar.tsx`); this file knows nothing about it.
 */
export interface SaveState {
  dirty: boolean;
  saving: boolean;
  /** A focused editor can reject saving without changing the shared draft. */
  canSave?: boolean;
  onSave: () => void | Promise<void>;
  /** Optional local-cache cleanup used only when user explicitly discards. */
  onDiscard?: () => void | Promise<void>;
  /**
   * Reset the staged edits in place, back to what is saved. Offered as the bar's "Discard" button;
   * without it the bar has no Discard (`onDiscard` is the leave-the-page cleanup, not a reset).
   */
  onRevert?: () => void | Promise<void>;
  /** How many things differ from what is saved, when the screen can count. Absent: "Unsaved changes". */
  changeCount?: number;
  /**
   * Where this unit's saved work shows up in the Publication Review; drives "Saved · not on the
   * server yet". A list when one save can reach several areas (a Map save can move NPC placements):
   * the state holds while ANY of them has Unpublished Changes.
   */
  publicationScope?: PublicationArea | readonly PublicationArea[];
  onConflictReload?: () => void | Promise<void>;
  /** Replaces impossible save-and-leave promises when several Save Units are dirty. */
  navigationReview?: { label: string; description: string };
}

interface PendingTransition {
  commit: () => void | Promise<void>;
  allowNextHistoryTraversal?: boolean;
}

// Navigation API is Baseline 2026, but is not in this project's TypeScript DOM version.
interface HistoryNavigation extends EventTarget {
  currentEntry: { key: string } | null;
  traverseTo(key: string): { finished: Promise<unknown> };
}
interface HistoryNavigateEvent extends Event {
  navigationType: string;
  destination: { url: string; key: string; sameDocument: boolean };
}

/** The translator of the bar's wording (`ServerActionBar` in the catalog). */
export type ActionBarT = ReturnType<typeof useTranslations<"ServerActionBar">>;

/** Where the save control sits. Inline pages keep the floating control only as a mobile fallback. */
type Placement = "bottom" | "top" | "inline";

export type ServerSaveGuardValue = {
  save: SaveState | null;
  setSave: (state: SaveState | null) => void;
  /** The shared save path: runs the registered save with feedback and remembers whether it failed. */
  runSave: () => Promise<boolean>;
  saveFailed: boolean;
  /**
   * The areas a save just reached, until the refetched review settles: the unit reads as "Saved ·
   * not on the server yet" at once instead of flashing clean while the review is on its way.
   */
  savedAwaitingReview: readonly PublicationArea[];
  placement: Placement;
  setPlacement: (p: Placement) => void;
  historyGuardSupported: boolean;
  requestTransition: (
    commit: PendingTransition["commit"],
    options?: { allowNextHistoryTraversal?: boolean },
  ) => void;
};

export const ServerSaveGuardContext = createContext<ServerSaveGuardValue | null>(null);

export function ServerSaveGuardProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("ServerActionBar");
  const [save, setSave] = useState<SaveState | null>(null);
  const [placement, setPlacement] = useState<Placement>("bottom");
  const [saveFailed, setSaveFailed] = useState(false);
  const [savedAwaitingReview, setSavedAwaitingReview] = useState<readonly PublicationArea[]>([]);
  const [historyGuardSupported, setHistoryGuardSupported] = useState(false);
  const [transition, setTransitionState] = useState<PendingTransition | null>(null);
  const queryClient = useContext(QueryClientContext);
  const saveRef = useRef(save);
  const transitionRef = useRef(transition);
  const committingRef = useRef(false);
  const allowNextHistoryTraversalRef = useRef(false);
  saveRef.current = save;
  transitionRef.current = transition;

  const saveAndRefreshPublication = useCallback(
    async (state: SaveState) => {
      const ok = await saveWithFeedback(state, t);
      if (ok && queryClient) {
        const scopes = publicationScopesOf(state.publicationScope);
        if (scopes.length > 0) setSavedAwaitingReview(scopes);
        void invalidatePublicationState(queryClient).finally(() =>
          setSavedAwaitingReview((current) => (current === scopes ? [] : current)),
        );
      }
      return ok;
    },
    [queryClient, t],
  );
  const runSave = useCallback(async () => {
    const current = saveRef.current;
    if (!current) return false;
    const ok = await saveAndRefreshPublication(current);
    setSaveFailed(!ok);
    return ok;
  }, [saveAndRefreshPublication]);
  // A new edit (or a clean unit) supersedes the last failure: the indicator reports the CURRENT state.
  const saveDirty = save?.dirty;
  useEffect(() => {
    if (!saveDirty) setSaveFailed(false);
  }, [saveDirty]);

  const setTransition = useCallback((next: PendingTransition | null) => {
    transitionRef.current = next;
    setTransitionState(next);
  }, []);

  const finishTransition = useCallback(
    async (pending: PendingTransition) => {
      if (committingRef.current || transitionRef.current !== pending) return;
      committingRef.current = true;
      setTransition(null);
      if (pending.allowNextHistoryTraversal) {
        allowNextHistoryTraversalRef.current = true;
        window.setTimeout(() => {
          allowNextHistoryTraversalRef.current = false;
        }, 1_000);
      }
      try {
        await pending.commit();
      } finally {
        committingRef.current = false;
      }
    },
    [setTransition],
  );

  const requestTransition = useCallback(
    (
      commit: PendingTransition["commit"],
      options?: { allowNextHistoryTraversal?: boolean },
    ) => {
      if (!saveRef.current?.dirty) {
        void commit();
        return;
      }
      // First intent wins. Repeated clicks and repeated Back events cannot stack dialogs.
      if (transitionRef.current) return;
      setTransition({ commit, ...options });
    },
    [setTransition],
  );

  useEffect(() => {
    if (!transition || save?.saving || save?.dirty) return;
    void finishTransition(transition);
  }, [finishTransition, save?.dirty, save?.saving, transition]);

  useEffect(() => {
    if (!save?.dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [save?.dirty]);

  useEffect(() => {
    const navigation = (window as Window & { navigation?: HistoryNavigation }).navigation;
    setHistoryGuardSupported(!!navigation);
    if (!navigation) return;

    let allowedKey: string | null = null;
    let mounted = true;
    let rollback: {
      readonly sourceKey: string;
      readonly destinationKey: string;
      restoring: boolean;
    } | null = null;

    const resume = async (key: string) => {
      allowedKey = key;
      try {
        await navigation.traverseTo(key).finished;
      } catch {
        allowedKey = null;
        toast.error(t("navigationInterrupted"));
      }
    };
    const askToExit = (key: string) => requestTransition(() => resume(key));
    const restoreSource = () => {
      const attempt = rollback;
      if (!attempt || attempt.restoring) return;
      attempt.restoring = true;
      void navigation.traverseTo(attempt.sourceKey).finished.catch(() => {
        if (!mounted || rollback !== attempt) return;
        attempt.restoring = false;
        toast.error(t("returnFailed"), {
          action: { label: t("returnAgain"), onClick: restoreSource },
        });
      });
    };
    const interceptHistory = (raw: Event) => {
      const event = raw as HistoryNavigateEvent;
      if (
        event.defaultPrevented ||
        event.navigationType !== "traverse" ||
        !event.destination.sameDocument
      )
        return;
      if (allowNextHistoryTraversalRef.current) {
        allowNextHistoryTraversalRef.current = false;
        return;
      }
      if (allowedKey === event.destination.key) {
        allowedKey = null;
        return;
      }
      if (rollback?.sourceKey === event.destination.key) return;
      if (rollback) {
        if (event.cancelable) event.preventDefault();
        restoreSource();
        return;
      }
      if (
        !saveRef.current?.dirty ||
        new URL(event.destination.url).pathname === window.location.pathname
      )
        return;
      if (event.cancelable) {
        event.preventDefault();
        askToExit(event.destination.key);
      } else if (navigation.currentEntry) {
        rollback = {
          sourceKey: navigation.currentEntry.key,
          destinationKey: event.destination.key,
          restoring: false,
        };
      }
    };
    const restoreBeforeRouter = (event: PopStateEvent) => {
      if (!rollback) return;
      event.stopImmediatePropagation();
      if (navigation.currentEntry?.key !== rollback.sourceKey) {
        restoreSource();
        return;
      }
      const destinationKey = rollback.destinationKey;
      rollback = null;
      askToExit(destinationKey);
    };

    navigation.addEventListener("navigate", interceptHistory);
    window.addEventListener("popstate", restoreBeforeRouter, true);
    return () => {
      mounted = false;
      navigation.removeEventListener("navigate", interceptHistory);
      window.removeEventListener("popstate", restoreBeforeRouter, true);
    };
  }, [requestTransition, t]);

  const saveAndContinue = useCallback(async () => {
    const pending = transitionRef.current;
    const current = saveRef.current;
    if (!pending) return true;
    if (current?.saving) return false;
    if (current && !(await saveAndRefreshPublication(current))) return false;
    await finishTransition(pending);
    return true;
  }, [finishTransition, saveAndRefreshPublication]);

  const discardAndContinue = useCallback(async () => {
    const pending = transitionRef.current;
    if (!pending) return true;
    try {
      await saveRef.current?.onDiscard?.();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("discardFailed"),
      );
      return false;
    }
    await finishTransition(pending);
    return true;
  }, [finishTransition, t]);

  return (
    <ServerSaveGuardContext.Provider
      value={{
        save,
        setSave,
        runSave,
        saveFailed,
        savedAwaitingReview,
        placement,
        setPlacement,
        historyGuardSupported,
        requestTransition,
      }}
    >
      {children}
      <ConfirmDialog
        open={!!transition && !save?.saving}
        onOpenChange={(open) => {
          if (!open) setTransition(null);
        }}
        title={t("unsavedTitle")}
        description={
          save?.navigationReview?.description ??
          t("unsavedDescription")
        }
        confirmLabel={t("discardAndContinue")}
        showCancel={false}
        onConfirm={discardAndContinue}
        alternateAction={
          save?.navigationReview
            ? {
                label: save.navigationReview.label,
                onClick: () => true,
              }
            : {
                label: t("saveAndContinue"),
                onClick: saveAndContinue,
              }
        }
      />
    </ServerSaveGuardContext.Provider>
  );
}

/** One guarded transition seam for Links, buttons, and browser history. */
export function useServerNavigationGuard() {
  const ctx = useContext(ServerSaveGuardContext);
  return {
    dirty: !!ctx?.save?.dirty,
    requestTransition:
      ctx?.requestTransition ??
      ((commit: PendingTransition["commit"]) => {
        void commit();
      }),
  };
}

/**
 * Pin the bar to the top (or bottom) for the lifetime of the calling screen. The immersive NPC sheet
 * uses `"top"`: its 3D stage owns the bottom of the screen (the equipment HUD), so the publish
 * cluster would collide with it — up top, under the editor strip, it is clear. Resets to `"bottom"`
 * on unmount so every other section keeps the default.
 */
export function useServerActionBarPlacement(placement: Placement) {
  const ctx = useContext(ServerSaveGuardContext);
  const setPlacement = ctx?.setPlacement;
  useEffect(() => {
    setPlacement?.(placement);
    return () => setPlacement?.("bottom");
  }, [setPlacement, placement]);
}

/**
 * Register the open screen's save state with the bar. Pass a STABLE `onSave` (a `useCallback`)
 * and the primitive dirty/saving flags; the registration clears itself when the screen unmounts,
 * so the "Save" button never lingers on a page that has nothing to save.
 */
export function useServerSave(state: SaveState) {
  const t = useTranslations("ServerActionBar");
  const { dirty, saving, onSave, canSave = true, changeCount } = state;
  // A list literal is a new array every render: register by its content so it cannot loop the effect.
  const scopeKey = publicationScopesOf(state.publicationScope).join(",");
  const ctx = useContext(ServerSaveGuardContext);
  const setSave = ctx?.setSave;
  const runSave = ctx?.runSave;
  // `onSave` is often a fresh closure each render; keep it in a ref so it does NOT re-trigger the
  // registration effect (which would set state → re-render → loop). Re-register only when the
  // dirty/saving FLAGS change; the registered callback always calls the latest `onSave`.
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const stateRef = useRef(state);
  stateRef.current = state;
  const hasConflictReload = !!state.onConflictReload;
  const hasDiscard = !!state.onDiscard;
  const hasRevert = !!state.onRevert;
  const navigationReviewLabel = state.navigationReview?.label;
  const navigationReviewDescription = state.navigationReview?.description;
  useEffect(() => {
    setSave?.({
      dirty,
      saving,
      canSave,
      ...(changeCount !== undefined ? { changeCount } : {}),
      ...(scopeKey ? { publicationScope: scopeKey.split(",") as PublicationArea[] } : {}),
      onSave: () => onSaveRef.current(),
      ...(hasConflictReload
        ? {
            onConflictReload: () => stateRef.current.onConflictReload?.(),
          }
        : {}),
      ...(hasDiscard
        ? {
            onDiscard: () => stateRef.current.onDiscard?.(),
          }
        : {}),
      ...(hasRevert
        ? {
            onRevert: () => stateRef.current.onRevert?.(),
          }
        : {}),
      ...(navigationReviewLabel && navigationReviewDescription
        ? {
            navigationReview: {
              label: navigationReviewLabel,
              description: navigationReviewDescription,
            },
          }
        : {}),
    });
    return () => setSave?.(null);
  }, [
    setSave,
    dirty,
    saving,
    canSave,
    changeCount,
    scopeKey,
    hasConflictReload,
    hasDiscard,
    hasRevert,
    navigationReviewLabel,
    navigationReviewDescription,
  ]);

  useEffect(() => {
    const keyboardSave = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s")
        return;
      event.preventDefault();
      if (dirty && !saving && stateRef.current.canSave !== false) {
        void (runSave
          ? runSave()
          : saveWithFeedback({ ...stateRef.current, onSave: onSaveRef.current }, t));
      }
    };
    window.addEventListener("keydown", keyboardSave);
    return () => {
      window.removeEventListener("keydown", keyboardSave);
    };
  }, [dirty, saving, runSave, t]);
  return ctx?.historyGuardSupported ?? false;
}

function reportSaveError(error: unknown, state: SaveState, t: ActionBarT): void {
  const message =
    error instanceof Error ? error.message : t("saveFailed");
  if (
    error instanceof ApiError &&
    error.status === 409 &&
    state.onConflictReload
  ) {
    toast.error(message, {
      duration: 10_000,
      action: {
        label: t("reloadLatest"),
        onClick: () => void state.onConflictReload?.(),
      },
    });
    return;
  }
  toast.error(message);
}

export async function saveWithFeedback(state: SaveState, t: ActionBarT): Promise<boolean> {
  if (state.canSave === false) {
    toast.error(t("fixInvalid"));
    return false;
  }
  try {
    await state.onSave();
    toast.success(t("saved"));
    return true;
  } catch (error) {
    reportSaveError(error, state, t);
    return false;
  }
}
