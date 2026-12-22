import type { ItemNameStyle } from "../item-name-style";

const LEGACY_COLORS: Record<string, string> = {
  "0": "#000000",
  "1": "#0000aa",
  "2": "#00aa00",
  "3": "#00aaaa",
  "4": "#aa0000",
  "5": "#aa00aa",
  "6": "#ffaa00",
  "7": "#aaaaaa",
  "8": "#555555",
  "9": "#5555ff",
  a: "#55ff55",
  b: "#55ffff",
  c: "#ff5555",
  d: "#ff55ff",
  e: "#ffff55",
  f: "#ffffff",
};
const LEGACY_DECORATIONS: Record<string, string> = {
  l: "bold",
  o: "italic",
  n: "underlined",
  m: "strikethrough",
  k: "obfuscated",
};
const NAMED_COLORS: Record<string, string> = {
  black: "#000000",
  dark_blue: "#0000aa",
  dark_green: "#00aa00",
  dark_aqua: "#00aaaa",
  dark_red: "#aa0000",
  dark_purple: "#aa00aa",
  gold: "#ffaa00",
  gray: "#aaaaaa",
  dark_gray: "#555555",
  blue: "#5555ff",
  green: "#55ff55",
  aqua: "#55ffff",
  red: "#ff5555",
  light_purple: "#ff55ff",
  yellow: "#ffff55",
  white: "#ffffff",
};

/** Whether a text carries legacy `&x` / `§x` codes. */
export function hasLegacyCodes(text: string): boolean {
  return /[&§][0-9a-fk-or]/i.test(text);
}

/** Rewrites legacy colour codes to MiniMessage tags; a reset closes every open tag. */
export function legacyToMiniMessage(text: string): string {
  let out = "";
  const open: string[] = [];
  const closeAll = () => {
    while (open.length) out += `</${open.pop()}>`;
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if ((char === "&" || char === "§") && index + 1 < text.length) {
      const code = text.charAt(index + 1).toLowerCase();
      if (LEGACY_COLORS[code]) {
        closeAll();
        out += `<${LEGACY_COLORS[code]}>`;
        open.push(LEGACY_COLORS[code]);
        index += 1;
        continue;
      }
      if (LEGACY_DECORATIONS[code]) {
        out += `<${LEGACY_DECORATIONS[code]}>`;
        open.push(LEGACY_DECORATIONS[code]);
        index += 1;
        continue;
      }
      if (code === "r") {
        closeAll();
        index += 1;
        continue;
      }
    }
    out += char;
  }
  closeAll();
  return out;
}

/** A MiniMessage text with every tag removed: what a slug, a title or a plain label is made from. */
export function stripMiniMessage(text: string): string {
  let plain = "";
  let cursor = 0;
  let open = text.indexOf("<");
  while (open !== -1) {
    const close = text.indexOf(">", open + 1);
    if (close === -1) break;
    plain += text.slice(cursor, open);
    cursor = close + 1;
    open = text.indexOf("<", cursor);
  }
  return plain + text.slice(cursor);
}

/**
 * A stored item name as the Studio edits and shows it. A name still carrying MiniMessage tags (a draft
 * imported before names were split) is read by `splitLeadingStyle`; any other keeps its own style.
 */
export function editableItemName(name: string, nameStyle?: ItemNameStyle): { name: string; nameStyle?: ItemNameStyle } {
  if (!name.includes("<")) return { name, nameStyle };
  const split = splitLeadingStyle(name);
  return { name: split.name, nameStyle: split.nameStyle };
}

/**
 * A MiniMessage (or legacy) text read into what the Studio edits: plain text plus one style — a paint
 * (a colour, or rainbow) and decorations. The first paint wins; a gradient keeps its first stop;
 * every tag the Studio cannot represent is dropped. `approximated` says the result lost something.
 */
export function splitLeadingStyle(name: string): { name: string; nameStyle?: ItemNameStyle; approximated: boolean } {
  const source = hasLegacyCodes(name) ? legacyToMiniMessage(name) : name;
  let approximated = source !== name;
  let paint: ItemNameStyle["paint"] | undefined;
  const decorations: NonNullable<ItemNameStyle["decorations"]> = {};
  let tagged = false;
  const text = source.replace(/<(\/?)([^<>]+)>/g, (_whole, closing: string, inner: string) => {
    tagged = true;
    if (closing) return "";
    const [head = "", ...args] = inner.trim().toLowerCase().split(":");
    const colour = colourOf(head === "color" || head === "colour" || head === "c" ? args[0] : head);
    if (colour || head === "rainbow" || head === "gradient") {
      if (paint) {
        approximated = true;
        return "";
      }
      if (head === "rainbow") paint = { kind: "rainbow" };
      else if (colour) paint = { kind: "solid", color: colour };
      else {
        const first = colourOf(args[0]);
        approximated = true;
        if (first) paint = { kind: "solid", color: first };
      }
      return "";
    }
    const decoration = DECORATION_TAGS[head];
    if (decoration) decorations[decoration] = true;
    else approximated = true;
    return "";
  });
  if (!tagged) return { name: source, approximated };
  const nameStyle: ItemNameStyle | undefined =
    paint || Object.keys(decorations).length
      ? {
          paint: paint ?? { kind: "solid", color: "#ffffff" },
          ...(Object.keys(decorations).length ? { decorations } : {}),
        }
      : undefined;
  return { name: text.replace(/\s+/g, " ").trim(), ...(nameStyle ? { nameStyle } : {}), approximated };
}

const DECORATION_TAGS: Record<string, "bold" | "italic" | "underline" | "strikethrough"> = {
  bold: "bold",
  b: "bold",
  italic: "italic",
  i: "italic",
  em: "italic",
  underlined: "underline",
  underline: "underline",
  u: "underline",
  strikethrough: "strikethrough",
  st: "strikethrough",
};

function colourOf(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (/^#[0-9a-f]{6}$/.test(value)) return value;
  return NAMED_COLORS[value];
}
