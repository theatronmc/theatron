"use client";

import { useCallback, createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ApiError } from "@/lib/api-client";
import { invalidatePublicationState, publicationScopesOf, type PublicationArea } from "@/lib/server-publication-state";

export interface SaveState {
  dirty: boolean;
  saving: boolean;
  canSave?: boolean;
  onSave: () => void | Promise<void>;
  onDiscard?: () => void | Promise<void>;
  onRevert?: () => void | Promise<void>;
  changeCount?: number;
  publicationScope?: PublicationArea | readonly PublicationArea[];
  onConflictReload?: () => void | Promise<void>;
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

export type ActionBarT = ReturnType<typeof useTranslations<"ServerActionBar">>;

type Placement = "bottom" | "top" | "inline";

export type ServerSaveGuardValue = {
  save: SaveState | null;
  setSave: (state: SaveState | null) => void;
  runSave: () => Promise<boolean>;
  saveFailed: boolean;
  savedAwaitingReview: readonly PublicationArea[];
  placement: Placement;
  setPlacement: (p: Placement) => void;
  historyGuardSupported: boolean;
  requestTransition: (commit: PendingTransition["commit"], options?: { allowNextHistoryTraversal?: boolean }) => void;
};

export const ServerSaveGuardContext = createContext<ServerSaveGuardValue | null>(null);

export function ServerSaveGuardProvider({ children }: Readonly<{ children: ReactNode }>) {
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
    (commit: PendingTransition["commit"], options?: { allowNextHistoryTraversal?: boolean }) => {
      if (!saveRef.current?.dirty) {
        void commit();
        return;
      }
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
      if (event.defaultPrevented || event.navigationType !== "traverse" || !event.destination.sameDocument) return;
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
      if (!saveRef.current?.dirty || new URL(event.destination.url).pathname === window.location.pathname) return;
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
      toast.error(error instanceof Error ? error.message : t("discardFailed"));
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
        description={save?.navigationReview?.description ?? t("unsavedDescription")}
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

export function useServerActionBarPlacement(placement: Placement) {
  const ctx = useContext(ServerSaveGuardContext);
  const setPlacement = ctx?.setPlacement;
  useEffect(() => {
    setPlacement?.(placement);
    return () => setPlacement?.("bottom");
  }, [setPlacement, placement]);
}

export function useServerSave(state: SaveState) {
  const t = useTranslations("ServerActionBar");
  const { dirty, saving, onSave, canSave = true, changeCount } = state;
  const scopeKey = publicationScopesOf(state.publicationScope).join(",");
  const ctx = useContext(ServerSaveGuardContext);
  const setSave = ctx?.setSave;
  const runSave = ctx?.runSave;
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
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      if (dirty && !saving && stateRef.current.canSave !== false) {
        void (runSave ? runSave() : saveWithFeedback({ ...stateRef.current, onSave: onSaveRef.current }, t));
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
  const message = error instanceof Error ? error.message : t("saveFailed");
  if (error instanceof ApiError && error.status === 409 && state.onConflictReload) {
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
