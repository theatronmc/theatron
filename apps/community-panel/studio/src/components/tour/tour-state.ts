import type { ServerLinkStatus } from "@apeyron-engineering/shared-types";

/** `none → offered → started → completed | dismissed(step)`; `none` is the absence of the entry. */
export interface TourState {
  status: "offered" | "started" | "completed" | "dismissed";
  /** 1-based step the tour reached, 0 before it started. */
  step: number;
  at: number;
}

const STATUSES: readonly string[] = ["offered", "started", "completed", "dismissed"];

/** `null` when nothing was stored or storage is unavailable. */
export function readTourState(key: string): TourState | null {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(key) ?? "null");
    const state = stored as Partial<TourState> | null;
    return state && STATUSES.includes(state.status as string) ? (state as TourState) : null;
  } catch {
    return null;
  }
}

export function writeTourState(key: string, state: Omit<TourState, "at">): TourState {
  const next = { ...state, at: Date.now() };
  try {
    window.localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Private window or blocked storage: the tour still works, it just may be offered again.
  }
  return next;
}

/**
 * The one-time invite: a wide enough screen, an author who can edit, a server that has connected at
 * least once, and a tour never offered in this browser. `state` is `undefined` until storage is read.
 */
export function shouldOfferTour(input: {
  width: number;
  minWidth: number;
  canEdit: boolean;
  linkStatus: ServerLinkStatus | undefined;
  state: TourState | null | undefined;
}): boolean {
  const { width, minWidth, canEdit, linkStatus, state } = input;
  return width >= minWidth && canEdit && !!linkStatus && linkStatus !== "never-connected" && state === null;
}
