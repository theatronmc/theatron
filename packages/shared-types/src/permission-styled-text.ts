export type StyledTextDecoration = "bold" | "italic" | "underline" | "strikethrough";
export type StyledTextDecorations = Partial<Record<StyledTextDecoration, true>>;
export type StyledTextPaint = { kind: "solid"; color: string } | { kind: "rainbow" };

export interface PermissionStyledText {
  text: string;
  paint: StyledTextPaint;
  decorations?: StyledTextDecorations;
}

export type PermissionMetaSourceSyntax = "plain" | "legacy_ampersand" | "legacy_section" | "minimessage" | "opaque";

export interface PermissionMetaSource {
  syntax: PermissionMetaSourceSyntax;
  value: string;
}

const RGB = /^#[0-9A-F]{6}$/;
const PORTABLE_LINE_BREAK = /\r\n|[\n\v\f\r\u0085\u2028\u2029]/;
const DECORATIONS: readonly StyledTextDecoration[] = ["bold", "italic", "underline", "strikethrough"];

const LEGACY_COLORS: Record<string, string> = {
  "0": "#000000",
  "1": "#0000AA",
  "2": "#00AA00",
  "3": "#00AAAA",
  "4": "#AA0000",
  "5": "#AA00AA",
  "6": "#FFAA00",
  "7": "#AAAAAA",
  "8": "#555555",
  "9": "#5555FF",
  a: "#55FF55",
  b: "#55FFFF",
  c: "#FF5555",
  d: "#FF55FF",
  e: "#FFFF55",
  f: "#FFFFFF",
};
const NAMED_COLORS: Record<string, string> = {
  black: "#000000",
  dark_blue: "#0000AA",
  dark_green: "#00AA00",
  dark_aqua: "#00AAAA",
  dark_red: "#AA0000",
  dark_purple: "#AA00AA",
  gold: "#FFAA00",
  gray: "#AAAAAA",
  dark_gray: "#555555",
  blue: "#5555FF",
  green: "#55FF55",
  aqua: "#55FFFF",
  red: "#FF5555",
  light_purple: "#FF55FF",
  yellow: "#FFFF55",
  white: "#FFFFFF",
};

export function normalizePermissionStyledText(value: PermissionStyledText): PermissionStyledText {
  if (PORTABLE_LINE_BREAK.test(value.text)) throw new Error("Permission text cannot contain a portable line break.");
  const text = value.text.trim();
  if (!text) throw new Error("Permission text cannot be empty.");
  if (graphemeCount(text) > 64) throw new Error("Permission text cannot exceed 64 grapheme clusters.");
  const paint: StyledTextPaint =
    value.paint.kind === "rainbow" ? { kind: "rainbow" } : { kind: "solid", color: value.paint.color.toUpperCase() };
  if (paint.kind === "solid" && !RGB.test(paint.color)) throw new Error("Permission text colour must be #RRGGBB.");
  const decorations: StyledTextDecorations = {};
  for (const decoration of DECORATIONS) if (value.decorations?.[decoration] === true) decorations[decoration] = true;
  return { text, paint, ...(Object.keys(decorations).length ? { decorations } : {}) };
}

function metaSyntaxOf(raw: string): PermissionMetaSourceSyntax {
  if (raw.includes("§")) return "legacy_section";
  if (/&[0-9a-fk-or]/i.test(raw)) return "legacy_ampersand";
  return raw.includes("<") ? "minimessage" : "plain";
}

function decodeMetaText(raw: string, syntax: PermissionMetaSourceSyntax): PermissionStyledText {
  if (syntax === "legacy_ampersand") return decodeLegacy(raw, "&");
  if (syntax === "legacy_section") return decodeLegacy(raw, "§");
  if (syntax === "minimessage") return decodeMiniMessage(raw);
  return normalizePermissionStyledText({ text: raw, paint: { kind: "solid", color: "#FFFFFF" } });
}

export function decodePermissionMetaText(raw: string): { style?: PermissionStyledText; source: PermissionMetaSource } {
  const syntax = metaSyntaxOf(raw);
  const source = { syntax, value: raw } satisfies PermissionMetaSource;
  try {
    return { style: decodeMetaText(raw, syntax), source };
  } catch {
    return { source: { syntax: "opaque", value: raw } };
  }
}

export function serializePermissionMetaText(style: PermissionStyledText, source?: PermissionMetaSource): string {
  if (source) return source.value;
  const normalized = normalizePermissionStyledText(style);
  const open: string[] = [normalized.paint.kind === "rainbow" ? "rainbow" : `color:${normalized.paint.color}`];
  if (normalized.decorations?.bold) open.push("bold");
  if (normalized.decorations?.italic) open.push("italic");
  if (normalized.decorations?.underline) open.push("underlined");
  if (normalized.decorations?.strikethrough) open.push("strikethrough");
  return (
    open.map((tag) => `<${tag}>`).join("") +
    normalized.text.replaceAll("\\", "\\\\").replaceAll("<", "\\<").replaceAll(">", "\\>") +
    [...open]
      .reverse()
      .map((tag) => `</${tag.split(":")[0]}>`)
      .join("")
  );
}

function decodeLegacy(raw: string, marker: "&" | "§"): PermissionStyledText {
  let text = "";
  let color = "#FFFFFF";
  let paintSeen = false;
  const decorations: StyledTextDecorations = {};
  for (let index = 0; index < raw.length; index += 1) {
    if (raw[index] !== marker || index + 1 >= raw.length) {
      text += raw[index];
      continue;
    }
    if (text) throw new Error("multiple legacy style runs are ambiguous");
    const code = raw.charAt(++index).toLowerCase();
    if (LEGACY_COLORS[code]) {
      if (paintSeen) throw new Error("multiple legacy colours are ambiguous");
      color = LEGACY_COLORS[code];
      paintSeen = true;
      continue;
    }
    if (code === "l" && !decorations.bold) decorations.bold = true;
    else if (code === "o" && !decorations.italic) decorations.italic = true;
    else if (code === "n" && !decorations.underline) decorations.underline = true;
    else if (code === "m" && !decorations.strikethrough) decorations.strikethrough = true;
    else throw new Error("unsupported legacy code");
  }
  return normalizePermissionStyledText({ text, paint: { kind: "solid", color }, decorations });
}

const MINI_MESSAGE_DECORATION_TAGS = new Map<string, StyledTextDecoration>([
  ["bold", "bold"],
  ["italic", "italic"],
  ["underlined", "underline"],
  ["underline", "underline"],
  ["strikethrough", "strikethrough"],
]);

function miniMessagePaintTag(tag: string): { paint: StyledTextPaint; close: string } | undefined {
  if (tag === "rainbow") return { paint: { kind: "rainbow" }, close: "rainbow" };
  if (/^color:#[0-9a-f]{6}$/.test(tag)) return { paint: { kind: "solid", color: tag.slice(6) }, close: "color" };
  if (/^#[0-9a-f]{6}$/.test(tag)) return { paint: { kind: "solid", color: tag }, close: tag };
  if (NAMED_COLORS[tag]) return { paint: { kind: "solid", color: NAMED_COLORS[tag] }, close: tag };
  return undefined;
}

function unescapeMiniMessageText(encoded: string): string {
  let text = "";
  for (let index = 0; index < encoded.length; index += 1) {
    const character = encoded[index];
    if (character === "<" || character === ">") throw new Error("nested or unescaped tag");
    if (character !== "\\") {
      text += character;
      continue;
    }
    const escaped = encoded[++index];
    if (escaped !== "\\" && escaped !== "<" && escaped !== ">") throw new Error("unsupported escape");
    text += escaped;
  }
  return text;
}

function decodeMiniMessage(raw: string): PermissionStyledText {
  let start = 0;
  let end = raw.length;
  let paint: StyledTextPaint = { kind: "solid", color: "#FFFFFF" };
  let paintSeen = false;
  const decorations: StyledTextDecorations = {};
  const closes: string[] = [];
  while (raw[start] === "<") {
    const close = raw.indexOf(">", start + 1);
    if (close < 0) throw new Error("unclosed tag");
    const tag = raw.slice(start + 1, close).toLowerCase();
    if (tag.startsWith("/")) break;
    const paintTag = miniMessagePaintTag(tag);
    const decoration = MINI_MESSAGE_DECORATION_TAGS.get(tag);
    if (paintTag) {
      if (paintSeen) throw new Error("multiple paints are ambiguous");
      paint = paintTag.paint;
      paintSeen = true;
      closes.push(paintTag.close);
    } else if (decoration && !decorations[decoration]) {
      decorations[decoration] = true;
      closes.push(tag);
    } else throw new Error("unsupported tag");
    start = close + 1;
  }
  for (const close of closes) {
    const suffix = `</${close}>`;
    if (!raw.slice(0, end).toLowerCase().endsWith(suffix)) throw new Error("unbalanced tag");
    end -= suffix.length;
  }
  if (end < start) throw new Error("overlapping tags");
  return normalizePermissionStyledText({ text: unescapeMiniMessageText(raw.slice(start, end)), paint, decorations });
}

function graphemeCount(value: string): number {
  const Segmenter = Intl.Segmenter;
  return Segmenter
    ? Array.from(new Segmenter(undefined, { granularity: "grapheme" }).segment(value)).length
    : Array.from(value).length;
}
