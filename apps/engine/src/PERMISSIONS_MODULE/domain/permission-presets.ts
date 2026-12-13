import type {
  PermissionMetaValue,
  PermissionPresetCatalogueView,
} from "@apeyron-engineering/shared-types";
import {
  normalizePermissionNode,
  permissionPresentationFor,
} from "./permission-node-presentations.ts";

interface CuratedPermissionPresetRole {
  key: string;
  displayName: string;
  weight: number;
  parentKey: string | null;
  abilities: string[];
  prefixes: PermissionMetaValue[];
}

interface CuratedPermissionPreset {
  key: string;
  title: string;
  description: string;
  defaultRoleKey: string;
  roles: CuratedPermissionPresetRole[];
  tracks: Array<{ key: string; displayName: string; roleKeys: string[] }>;
}

function prefix(
  text: string,
  color: string,
  priority: number,
  bold = false,
): PermissionMetaValue {
  return {
    value: text,
    style: {
      text,
      paint: { kind: "solid", color },
      ...(bold ? { decorations: { bold: true as const } } : {}),
    },
    priority,
    contexts: [],
    expiresAt: null,
  };
}

export const PERMISSION_PRESETS: readonly CuratedPermissionPreset[] = [
  {
    key: "staff",
    title: "Staff",
    description:
      "Adds a ready-to-edit Player, Helper, Moderator and Admin hierarchy, with a Staff promotion track.",
    defaultRoleKey: "player",
    roles: [
      {
        key: "player",
        displayName: "Player",
        weight: 0,
        parentKey: null,
        abilities: [],
        prefixes: [],
      },
      {
        key: "helper",
        displayName: "Helper",
        weight: 10,
        parentKey: "player",
        abilities: ["minecraft.command.kick", "minecraft.command.teleport"],
        prefixes: [prefix("[Helper]", "#55FFFF", 10)],
      },
      {
        key: "moderator",
        displayName: "Moderator",
        weight: 20,
        parentKey: "helper",
        abilities: [
          "minecraft.command.ban",
          "minecraft.command.pardon",
          "minecraft.command.banlist",
        ],
        prefixes: [prefix("[Mod]", "#FFAA00", 20)],
      },
      {
        key: "admin",
        displayName: "Admin",
        weight: 30,
        parentKey: "moderator",
        abilities: [
          "minecraft.command.gamemode",
          "minecraft.command.clear",
          "minecraft.command.give",
          "minecraft.command.item",
          "minecraft.command.effect",
          "minecraft.command.experience",
          "minecraft.command.say",
        ],
        prefixes: [prefix("[Admin]", "#FF5555", 30, true)],
      },
    ],
    tracks: [
      {
        key: "staff",
        displayName: "Staff",
        roleKeys: ["helper", "moderator", "admin"],
      },
    ],
  },
];

export function resolvePermissionPresetCatalogue(
  catalog: Array<Record<string, unknown>>,
  catalogRevision: string | null,
): PermissionPresetCatalogueView {
  const observedNodes = new Set(
    catalog.flatMap((item) =>
      typeof item.node === "string" ? [normalizePermissionNode(item.node)] : [],
    ),
  );

  return {
    catalogRevision,
    nonExhaustive: true,
    presets: PERMISSION_PRESETS.map((preset) => ({
      key: preset.key,
      title: preset.title,
      description: preset.description,
      canApply: catalogRevision !== null,
      unavailableAbilities: preset.roles
        .flatMap((role) => role.abilities)
        .filter((node) => !observedNodes.has(normalizePermissionNode(node)))
        .map((node) => permissionPresentationFor(node)?.label ?? node),
      defaultRoleKey: preset.defaultRoleKey,
      roles: preset.roles.map((role) => ({
        key: role.key,
        displayName: role.displayName,
        weight: role.weight,
        parentKey: role.parentKey,
        permissionNodes: role.abilities.filter((node) =>
          observedNodes.has(normalizePermissionNode(node)),
        ),
        prefixes: structuredClone(role.prefixes),
      })),
      tracks: preset.tracks.map((track) => ({
        ...track,
        roleKeys: [...track.roleKeys],
      })),
    })),
  };
}
