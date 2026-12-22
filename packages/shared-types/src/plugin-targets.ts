/**
 * The exact Paper lanes a plugin release may ship for (ADR-0068, ADR-0134). One row per stable
 * Paper version from 1.21.4; the same facts `apps/plugin/targets.json` holds, kept in sync by
 * `test/plugin-targets.test.ts`. Engine, web and scripts read this list; none of them names a lane.
 */
export const PLUGIN_EXACT_TARGET_NAMES = [
  "paper-1.21.4",
  "paper-1.21.6",
  "paper-1.21.7",
  "paper-1.21.8",
  "paper-1.21.10",
  "paper-1.21.11",
  "paper-26.1.2",
  "paper-26.2",
  "paper-26.3",
] as const;

export type PluginExactTargetName = (typeof PLUGIN_EXACT_TARGET_NAMES)[number];

export interface PluginExactTarget {
  readonly name: PluginExactTargetName;
  readonly minecraftVersion: string;
  /** Bytecode level the lane's jars are compiled to; 21 for 1.21.x, 25 for 26.x. */
  readonly javaRelease: 21 | 25;
  /** Client protocol number; 1.21.7 and 1.21.8 share one. */
  readonly protocol: number;
  /** Resource-pack format; the minor and `min_format`/`max_format` range exist from 1.21.9. */
  readonly packFormat: number;
  readonly packFormatMinor: number;
  readonly packFormatRange: boolean;
}

export const PLUGIN_EXACT_TARGETS: readonly PluginExactTarget[] = Object.freeze([
  {
    name: "paper-1.21.4",
    minecraftVersion: "1.21.4",
    javaRelease: 21,
    protocol: 769,
    packFormat: 46,
    packFormatMinor: 0,
    packFormatRange: false,
  },
  {
    name: "paper-1.21.6",
    minecraftVersion: "1.21.6",
    javaRelease: 21,
    protocol: 771,
    packFormat: 63,
    packFormatMinor: 0,
    packFormatRange: false,
  },
  {
    name: "paper-1.21.7",
    minecraftVersion: "1.21.7",
    javaRelease: 21,
    protocol: 772,
    packFormat: 64,
    packFormatMinor: 0,
    packFormatRange: false,
  },
  {
    name: "paper-1.21.8",
    minecraftVersion: "1.21.8",
    javaRelease: 21,
    protocol: 772,
    packFormat: 64,
    packFormatMinor: 0,
    packFormatRange: false,
  },
  {
    name: "paper-1.21.10",
    minecraftVersion: "1.21.10",
    javaRelease: 21,
    protocol: 773,
    packFormat: 69,
    packFormatMinor: 0,
    packFormatRange: true,
  },
  {
    name: "paper-1.21.11",
    minecraftVersion: "1.21.11",
    javaRelease: 21,
    protocol: 774,
    packFormat: 75,
    packFormatMinor: 0,
    packFormatRange: true,
  },
  {
    name: "paper-26.1.2",
    minecraftVersion: "26.1.2",
    javaRelease: 25,
    protocol: 775,
    packFormat: 84,
    packFormatMinor: 0,
    packFormatRange: true,
  },
  {
    name: "paper-26.2",
    minecraftVersion: "26.2",
    javaRelease: 25,
    protocol: 776,
    packFormat: 88,
    packFormatMinor: 0,
    packFormatRange: true,
  },
  {
    name: "paper-26.3",
    minecraftVersion: "26.3",
    javaRelease: 25,
    protocol: 777,
    packFormat: 97,
    packFormatMinor: 1,
    packFormatRange: true,
  },
]);

export function pluginExactTarget(name: string): PluginExactTarget | undefined {
  return PLUGIN_EXACT_TARGETS.find((target) => target.name === name);
}
