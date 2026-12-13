import {
  // Coins,
  Gauge,
  Home,
  Map as MapIcon,
  Network,
  Package,
  ScrollText,
  Shapes,
  SlidersHorizontal,
  Terminal,
  UserRound,
  Users,
  Send,
  ShieldCheck,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { featureFlags, type FeatureFlag } from "./feature-flags";

/**
 * THE SERVER WORKSPACE'S SECTIONS — one registry, consumed by the second-level nav and by
 * every later phase that adds a screen.
 *
 * ## Why a registry and not eleven `<Link>`s in the nav
 *
 * The prompt's §7 lists eleven sections; six of them do not exist yet and land across phases
 * 5–8. Written as markup, "which sections exist" would be a fact spread over the nav
 * component, the flag checks, and whatever else grows a link — and the day `console` ships,
 * three files have to agree. Here, a phase flips one `status` field.
 *
 * ## `status` is honesty, not a rollout stage
 *
 * - `ready`   — the route exists and works. Rendered.
 * - `flagged` — the screen exists but its capability does not; §2.1 requires it to sit behind
 *               a flag with an empty state that admits the transport is missing. Rendered
 *               only when its flag is on.
 * - `planned` — there is no route. NOT RENDERED AT ALL.
 *
 * That last one keeps UNBUILT sections (no route) out of the nav entirely — a `planned` entry
 * would be a dead link the operator cannot tell from a broken one.
 *
 * A DIFFERENT case is a section whose route DOES exist and works but whose feature is being
 * held back as "coming soon" (a product call). Those are NOT `planned`: the section stays
 * `ready` here, and `lib/features.ts` decides — from ONE registry — whether it renders as a
 * live link or as a visible, badged, non-clickable "Coming soon" entry (`isSegmentComingSoon`). So
 * the nav still never shows a dead link; it shows either what you can open or an honest,
 * deliberately-disabled placeholder. Flip the feature's `available` to make it a link again.
 */
export type SectionStatus = "ready" | "flagged" | "planned";

/** The key of a section's name in the `DashboardSidebar.sections` catalog namespace. */
export type SectionLabelKey =
  | "overview"
  | "console"
  | "settings"
  | "players"
  | "permissions"
  | "diagnostics"
  | "studio"
  | "map"
  | "flow"
  | "ezQuest"
  | "home"
  | "npc"
  | "items"
  | "publish";

export interface ServerSection {
  /** The URL segment under `/workspace/servers/:id/`. */
  segment: string;
  /** English, and the accessible name the e2e specs address it by (they run in English). */
  label: string;
  /** What the rail shows: the section's name in the reader's Interface Language. */
  labelKey: SectionLabelKey;
  /** One line under the label in the nav — these sections are not self-evident from a word. */
  hint: string;
  icon: LucideIcon;
  status: SectionStatus;
  /** Required when `status` is `flagged`; the section appears only while this flag is on. */
  flag?: FeatureFlag;
  /** Drop from the mobile bottom bar — the desktop rail still shows it. The phone bar is kept
   *  to the essentials (Overview, Settings, Players, Map, Publish); everything else is tagged here,
   *  including canvas editors (Flow) that are unusable on a phone anyway. */
  hideOnMobile?: boolean;
}

export interface SectionGroup {
  /** Rendered as a quiet heading. Eleven flat items is a list; grouped, it is a structure. */
  title: string;
  sections: ServerSection[];
}

/**
 * The groups answer "what am I doing right now", not "what data model is this".
 *
 * `Operations` is the running server, including who is online. `World` is the authored world
 * that gets deployed into it. Reusable content catalogs live inside the Studio sub-navigation.
 * The split matters because the vision's whole claim is that authoring and operating are different
 * activities by different people.
 */
export const SERVER_SECTION_GROUPS: SectionGroup[] = [
  {
    title: "Operations",
    sections: [
      {
        segment: "overview",
        label: "Overview",
        labelKey: "overview",
        hint: "Status, connection, capacity",
        icon: Gauge,
        status: "ready",
      },
      {
        segment: "console",
        label: "Console",
        labelKey: "console",
        hint: "Typed, verified operations",
        icon: Terminal,
        status: "flagged",
        flag: "intentConsole",
      },
      {
        segment: "settings",
        label: "Settings",
        labelKey: "settings",
        hint: "Game mode, difficulty and other server rules",
        icon: SlidersHorizontal,
        status: "ready",
      },
      {
        segment: "players",
        label: "Players",
        labelKey: "players",
        hint: "Who is online on this server",
        icon: Users,
        status: "ready",
      },
      {
        segment: "permissions",
        label: "Permissions",
        labelKey: "permissions",
        hint: "Server roles, grants and promotion paths",
        icon: ShieldCheck,
        status: "ready",
        hideOnMobile: true,
      },
    ],
  },
  {
    title: "World",
    sections: [
      {
        segment: "studio/map",
        label: "Studio",
        labelKey: "studio",
        hint: "Create any content: NPCs, game modes, worlds…",
        icon: Shapes,
        status: "ready",
        // The phone bar holds five cells: Overview, Settings, Players, Map, Publish. Studio's
        // editors are canvas tools that are unusable on a phone.
        hideOnMobile: true,
      },
      {
        segment: "world",
        label: "Map",
        labelKey: "map",
        hint: "Place NPCs, PvP zones and points of interest on the world",
        icon: MapIcon,
        status: "ready",
      },
      {
        segment: "publish",
        label: "Publish",
        labelKey: "publish",
        hint: "Review saved changes and send them to the game",
        icon: Send,
        status: "ready",
      },
      {
        segment: "flow",
        label: "Flow",
        labelKey: "flow",
        hint: "The global n8n-style canvas: drag & drop components, wired together",
        icon: Network,
        status: "planned",
        hideOnMobile: true,
      },
      {
        segment: "quests",
        label: "Quests",
        labelKey: "ezQuest",
        hint: "Objectives and game modes",
        icon: ScrollText,
        status: "flagged",
        flag: "quests",
      },
      // NOTE: neither `scenarios` nor `npcs` here. Both belong to the Studio workspace and live
      // ONLY in `STUDIO_SECTIONS` (below) — NPC moved out of the World group so the whole cast is
      // authored inside Studio. The old servers-table "configure the world" inbound lands on the
      // server root → `overview`.
    ],
  },
];

/** True when a section should be rendered — `ready`, or `flagged` with its flag on. */
export function isSectionVisible(section: ServerSection): boolean {
  if (section.status === "ready") return true;
  if (section.status === "flagged" && section.flag)
    return featureFlags[section.flag];
  return false;
}

/**
 * The groups, filtered to what is actually openable, with empty groups dropped.
 *
 * A group whose every section is still `planned` must not render its heading — an
 * "Operations" label over nothing reads as a failed fetch rather than as work not yet done.
 */
export function visibleSectionGroups(options?: {
  mobile?: boolean;
  operations?: ServerSection[];
}): SectionGroup[] {
  return SERVER_SECTION_GROUPS.map((group) => ({
    ...group,
    sections: group.sections.concat(group.title === "Operations" ? options?.operations ?? [] : [])
      .filter(isSectionVisible)
      .filter((section) => !options?.mobile || !section.hideOnMobile),
  })).filter((group) => group.sections.length > 0);
}

/** Every visible section, flattened — for "is this URL a known section" checks. */
export function visibleSections(options?: {
  mobile?: boolean;
}): ServerSection[] {
  return visibleSectionGroups(options).flatMap((group) => group.sections);
}

/**
 * The one server-level projection used by the mobile app bar in every server sub-workspace: Overview,
 * Settings, Players, Map and Publish. Studio (its editors are canvas tools) and Permissions stay on
 * the desktop rail; a sixth cell would not fit a phone's bar beside the account cell.
 */
export function visibleMobileServerSections(): ServerSection[] {
  return visibleSections({ mobile: true });
}

/**
 * THE STUDIO SUB-NAV — Studio is a mini-workspace with its OWN second-level rail (product owner's
 * call), not an accordion under the `studio` server section. Same shape/idiom as the server
 * sections so `Sidebar` renders it with the same `RailLink`. Segments are relative to the server
 * root. Every entry is a canonical Studio-owned `studio/*` address.
 */
export const STUDIO_SECTIONS: ServerSection[] = [
  {
    segment: "studio/map",
    label: "Map",
    labelKey: "home",
    hint: "The map: create NPCs, zones and points of interest",
    icon: Home,
    status: "ready",
  },
  {
    segment: "studio/flow",
    label: "Flow",
    labelKey: "flow",
    hint: "The global n8n-style canvas: drag & drop components, wired together",
    icon: Network,
    status: "ready",
    hideOnMobile: true,
  },
  {
    segment: "studio/npcs",
    label: "NPC",
    labelKey: "npc",
    hint: "The world's inhabitants, one by one",
    // A person, not the generic `Sparkles`: a spark says "magic/new", not "character", so it never
    // read as NPCs. Matches the map inspector's own npc glyph (`UserRound`).
    icon: UserRound,
    status: "ready",
    // Hidden from the mobile Studio sub-nav: the NPC sheet is an immersive canvas (floating HUD
    // cards, a 3D stage) that is unusable on a phone — same reason Flow carries `hideOnMobile`.
    // The desktop rail still shows it.
    hideOnMobile: true,
  },
  {
    segment: "studio/quests",
    label: "Quests",
    labelKey: "ezQuest",
    hint: "Quests and objectives derived from the story state",
    icon: ScrollText,
    status: "ready",
  },
  {
    segment: "studio/items",
    label: "Items",
    labelKey: "items",
    hint: "The item catalog",
    icon: Package,
    status: "ready",
    hideOnMobile: true,
  },
  // {
  //   segment: "studio/economy",
  //   label: "Economy",
  //   hint: "This world's currencies",
  //   icon: Coins,
  //   status: "ready",
  //   hideOnMobile: true,
  // },
  {
    segment: "publish",
    label: "Publish",
    labelKey: "publish",
    hint: "Review saved changes and send them to the game",
    icon: Send,
    status: "ready",
  },
];

export function visibleStudioSections(): ServerSection[] {
  return STUDIO_SECTIONS.filter(isSectionVisible);
}
