import { required } from "./required";

export const GESTURE_TALK_ID = "theatron:talk";

export const GESTURE_AUDIENCES = ["private", "nearby"] as const;
export type GestureAudience = (typeof GESTURE_AUDIENCES)[number];

export const GESTURE_PLAYBACK_MODES = ["once", "loop"] as const;
export type GesturePlaybackMode = (typeof GESTURE_PLAYBACK_MODES)[number];

export const GESTURE_LOOP_SECONDS_MIN = 1;
export const GESTURE_LOOP_SECONDS_MAX = 60;

export interface GestureCatalogEntry {
  id: string;
  label: string;
  defaultMode: GesturePlaybackMode;
  /** Loop duration applied when the Creator picks this clip (and used if they switch to loop). */
  defaultDurationSeconds: number;
  defaultAudience: GestureAudience;
}

export const GESTURE_CATALOG: readonly GestureCatalogEntry[] = Object.freeze([
  { id: GESTURE_TALK_ID, label: "Talk", defaultMode: "loop", defaultDurationSeconds: 5, defaultAudience: "private" },
  {
    id: "theatron:backflip",
    label: "Backflip",
    defaultMode: "once",
    defaultDurationSeconds: 5,
    defaultAudience: "nearby",
  },
  { id: "theatron:floss", label: "Floss", defaultMode: "once", defaultDurationSeconds: 5, defaultAudience: "nearby" },
  {
    id: "theatron:take_l",
    label: "Take the L",
    defaultMode: "once",
    defaultDurationSeconds: 5,
    defaultAudience: "nearby",
  },
  { id: "theatron:wave", label: "Wave", defaultMode: "loop", defaultDurationSeconds: 3, defaultAudience: "private" },
  { id: "theatron:dab", label: "Dab", defaultMode: "once", defaultDurationSeconds: 5, defaultAudience: "nearby" },
  { id: "theatron:yes", label: "Yes", defaultMode: "once", defaultDurationSeconds: 5, defaultAudience: "nearby" },
  { id: "theatron:no", label: "No", defaultMode: "once", defaultDurationSeconds: 5, defaultAudience: "nearby" },
  { id: "theatron:point", label: "Point", defaultMode: "once", defaultDurationSeconds: 5, defaultAudience: "nearby" },
  { id: "theatron:shrug", label: "Shrug", defaultMode: "once", defaultDurationSeconds: 5, defaultAudience: "nearby" },
  { id: "theatron:clap", label: "Clap", defaultMode: "loop", defaultDurationSeconds: 4, defaultAudience: "nearby" },
  {
    id: "theatron:moonwalk",
    label: "Moonwalk",
    defaultMode: "once",
    defaultDurationSeconds: 6,
    defaultAudience: "nearby",
  },
  {
    id: "theatron:celebrate",
    label: "Celebrate",
    defaultMode: "once",
    defaultDurationSeconds: 5,
    defaultAudience: "nearby",
  },
  {
    id: "theatron:death",
    label: "Collapse",
    defaultMode: "loop",
    defaultDurationSeconds: 10,
    defaultAudience: "nearby",
  },
  { id: "theatron:six_seven", label: "6-7", defaultMode: "loop", defaultDurationSeconds: 4, defaultAudience: "nearby" },
] satisfies GestureCatalogEntry[]);

export interface GestureClipLock {
  productId: string;
  title: string;
}

export interface GestureClipAvailability extends GestureCatalogEntry {
  lockedBy: GestureClipLock[];
}

export function formatPackNames(packs: readonly { title: string }[]): string {
  return packs.map((pack) => `“${pack.title}”`).join(" or ");
}

export function gestureCatalogEntry(id: unknown): GestureCatalogEntry | undefined {
  return GESTURE_CATALOG.find((entry) => entry.id === id);
}

export function isSellableGestureClip(id: string): boolean {
  return id !== GESTURE_TALK_ID && gestureCatalogEntry(id) !== undefined;
}

// A type alias, not an interface, so it stays assignable to `Record<string, unknown>` like the
// other action configurations.
export type GestureNodeConfig = {
  clipId: string;
  audience: GestureAudience;
  mode: GesturePlaybackMode;
  durationSeconds: number;
};

export function gestureNodeConfigForClip(clipId: string): GestureNodeConfig {
  const entry =
    gestureCatalogEntry(clipId) ?? required(gestureCatalogEntry(GESTURE_TALK_ID), `gesture ${GESTURE_TALK_ID}`);
  return {
    clipId: entry.id,
    audience: entry.defaultAudience,
    mode: entry.defaultMode,
    durationSeconds: entry.defaultDurationSeconds,
  };
}
