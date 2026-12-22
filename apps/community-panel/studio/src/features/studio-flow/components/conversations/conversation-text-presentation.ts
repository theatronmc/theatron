import {
  type ConversationText,
  type ConversationTextInlineSegment,
  type ConversationTextPaint,
} from "@apeyron-engineering/shared-types";
import { MINECRAFT_COLOR_HEX, MINECRAFT_RAINBOW_COLORS } from "@/lib/minecraft-colors";

export type ConversationTextPresentationInlinePart =
  | { lineBreak: true }
  | {
      text: string;
      color: string;
      paint?: ConversationTextPaint;
      bold: boolean;
      italic: boolean;
      underline: boolean;
      strikethrough: boolean;
    };
export type ConversationTextPresentationPart =
  | ConversationTextPresentationInlinePart
  | {
      list: true;
      listType: "ordered" | "unordered";
      items: ConversationTextPresentationInlinePart[][];
    };

export function conversationTextPresentation(text: ConversationText): ConversationTextPresentationPart[] {
  return text.segments.map((segment) =>
    segment.kind === "list"
      ? {
          list: true as const,
          listType: segment.listType,
          items: segment.items.map((item) => item.segments.map(presentInlineSegment)),
        }
      : presentInlineSegment(segment),
  );
}

function presentInlineSegment(segment: ConversationTextInlineSegment): ConversationTextPresentationInlinePart {
  return segment.kind === "lineBreak" ? { lineBreak: true } : presentSegment(segment);
}

function presentSegment(
  segment: Extract<ConversationTextInlineSegment, { kind: "text" }>,
): Exclude<ConversationTextPresentationInlinePart, { lineBreak: true }> {
  const enabled = (decoration: "bold" | "italic" | "underline" | "strikethrough") =>
    segment.decorations?.[decoration] === true;
  return {
    text: segment.text,
    color: segment.paint?.kind === "solid" ? segment.paint.color : MINECRAFT_COLOR_HEX.white,
    ...(segment.paint ? { paint: segment.paint } : {}),
    bold: enabled("bold"),
    italic: enabled("italic"),
    underline: enabled("underline"),
    strikethrough: enabled("strikethrough"),
  };
}

export function lexicalPaintStyle(paint: ConversationTextPaint | undefined): string {
  if (!paint) return "";
  if (paint.kind === "solid") {
    return `--theatron-paint:solid;--theatron-colors:${paint.color};color:${paint.color}`;
  }
  const colors = MINECRAFT_RAINBOW_COLORS;
  return [
    `--theatron-paint:${paint.kind}`,
    `--theatron-colors:${colors.join(",")}`,
    `background-image:linear-gradient(90deg,${colors.join(",")})`,
    "background-clip:text",
    "-webkit-background-clip:text",
    "color:transparent",
  ].join(";");
}

export function paintFromLexicalStyle(style: string): ConversationTextPaint | undefined {
  const properties = styleProperties(style);
  const kind = properties.get("--theatron-paint");
  if (kind === "rainbow") return { kind };
  const colors = (properties.get("--theatron-colors") ?? "").split(",").filter(Boolean);
  if (kind === "solid" && colors[0]) return { kind, color: colors[0] };
  return undefined;
}

function styleProperties(style: string): Map<string, string> {
  const properties = new Map<string, string>();
  for (const declaration of style.split(";")) {
    const separator = declaration.indexOf(":");
    if (separator <= 0) continue;
    properties.set(declaration.slice(0, separator).trim(), declaration.slice(separator + 1).trim());
  }
  return properties;
}
