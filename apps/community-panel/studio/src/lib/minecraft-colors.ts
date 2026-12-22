export const MINECRAFT_COLORS = [
  ["white", "White"],
  ["yellow", "Yellow"],
  ["gold", "Gold"],
  ["red", "Red"],
  ["dark_red", "Dark red"],
  ["light_purple", "Purple"],
  ["dark_purple", "Dark purple"],
  ["blue", "Blue"],
  ["dark_blue", "Dark blue"],
  ["aqua", "Cyan"],
  ["dark_aqua", "Dark cyan"],
  ["green", "Green"],
  ["dark_green", "Dark green"],
  ["gray", "Gray"],
  ["dark_gray", "Dark gray"],
  ["black", "Black"],
] as const;

export type MinecraftColor = (typeof MINECRAFT_COLORS)[number][0];

export const MINECRAFT_COLOR_HEX: Record<MinecraftColor, string> = {
  white: "#FFFFFF",
  yellow: "#FFFF55",
  gold: "#FFAA00",
  red: "#FF5555",
  dark_red: "#AA0000",
  light_purple: "#FF55FF",
  dark_purple: "#AA00AA",
  blue: "#5555FF",
  dark_blue: "#0000AA",
  aqua: "#55FFFF",
  dark_aqua: "#00AAAA",
  green: "#55FF55",
  dark_green: "#00AA00",
  gray: "#AAAAAA",
  dark_gray: "#555555",
  black: "#000000",
};

export function minecraftColorValue(value: unknown): MinecraftColor | undefined {
  return MINECRAFT_COLORS.some(([color]) => color === value) ? (value as MinecraftColor) : undefined;
}

export function minecraftColorCss(color: MinecraftColor): string {
  return `var(--minecraft-color-${color})`;
}

const RAINBOW_ORDER = ["red", "gold", "yellow", "green", "aqua", "blue", "light_purple"] as const;

/** The seven colors Minecraft's rainbow text cycles through, as hex. */
export const MINECRAFT_RAINBOW_COLORS: readonly string[] = RAINBOW_ORDER.map((color) => MINECRAFT_COLOR_HEX[color]);

export const MINECRAFT_RAINBOW_GRADIENT = `linear-gradient(90deg,${MINECRAFT_RAINBOW_COLORS.join(",")})`;
