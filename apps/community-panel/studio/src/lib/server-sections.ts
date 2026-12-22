import {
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

export type SectionStatus = "ready" | "flagged" | "planned";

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
  segment: string;
  label: string;
  labelKey: SectionLabelKey;
  hint: string;
  icon: LucideIcon;
  status: SectionStatus;
  flag?: FeatureFlag;
  hideOnMobile?: boolean;
}

export interface SectionGroup {
  title: string;
  sections: ServerSection[];
}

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
    ],
  },
];

export function isSectionVisible(section: ServerSection): boolean {
  if (section.status === "ready") return true;
  if (section.status === "flagged" && section.flag) return featureFlags[section.flag];
  return false;
}

export function visibleSectionGroups(options?: { mobile?: boolean; operations?: ServerSection[] }): SectionGroup[] {
  return SERVER_SECTION_GROUPS.map((group) => ({
    ...group,
    sections: group.sections
      .concat(group.title === "Operations" ? (options?.operations ?? []) : [])
      .filter(isSectionVisible)
      .filter((section) => !options?.mobile || !section.hideOnMobile),
  })).filter((group) => group.sections.length > 0);
}

export function visibleSections(options?: { mobile?: boolean }): ServerSection[] {
  return visibleSectionGroups(options).flatMap((group) => group.sections);
}

export function visibleMobileServerSections(): ServerSection[] {
  return visibleSections({ mobile: true });
}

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
    icon: UserRound,
    status: "ready",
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
