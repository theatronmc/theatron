import type { ServerLinkStatus } from "@apeyron-engineering/shared-types";
import { ignoreBrowserRefusal } from "@/lib/ignore-browser-refusal";

export interface TourState {
  status: "offered" | "started" | "completed" | "dismissed";
  step: number;
  at: number;
}

const STATUSES: readonly string[] = ["offered", "started", "completed", "dismissed"];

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
  const serialized = JSON.stringify(next);
  ignoreBrowserRefusal(() => window.localStorage.setItem(key, serialized));
  return next;
}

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
