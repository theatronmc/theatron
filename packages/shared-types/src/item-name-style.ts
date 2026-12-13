import type {
  StyledTextPaint,
  StyledTextDecorations,
} from "./permission-styled-text";

export interface ItemNameStyle {
  paint: StyledTextPaint;
  decorations?: StyledTextDecorations;
}

export function isItemNameStyle(value: unknown): value is ItemNameStyle {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const style = value as Record<string, unknown>;
  if (Object.keys(style).some((key) => !["paint", "decorations"].includes(key)))
    return false;
  const paint = style.paint as Record<string, unknown> | undefined;
  if (!paint || typeof paint !== "object" || Array.isArray(paint)) return false;
  if (paint.kind === "rainbow") {
    if (Object.keys(paint).some((key) => key !== "kind")) return false;
  } else if (
    paint.kind !== "solid" ||
    typeof paint.color !== "string" ||
    !/^#[0-9a-f]{6}$/i.test(paint.color) ||
    Object.keys(paint).some((key) => !["kind", "color"].includes(key))
  )
    return false;
  if (style.decorations === undefined) return true;
  return (
    !!style.decorations &&
    typeof style.decorations === "object" &&
    !Array.isArray(style.decorations) &&
    Object.entries(style.decorations).every(
      ([key, value]) =>
        ["bold", "italic", "underline", "strikethrough"].includes(key) &&
        value === true,
    )
  );
}

/** Compile editor formatting to the MiniMessage string consumed by both Paper targets. */
export function itemNameMiniMessage(
  name: string,
  style?: ItemNameStyle,
): string {
  if (!style) return name;
  const tags = [
    style.paint.kind === "rainbow" ? "rainbow" : `color:${style.paint.color}`,
  ];
  for (const key of ["bold", "italic", "underline", "strikethrough"] as const) {
    if (style.decorations?.[key])
      tags.push(key === "underline" ? "underlined" : key);
  }
  const escaped = name.replaceAll("\\", "\\\\").replaceAll("<", "\\<");
  return (
    tags.map((tag) => `<${tag}>`).join("") +
    escaped +
    [...tags]
      .reverse()
      .map((tag) => `</${tag.split(":")[0]}>`)
      .join("")
  );
}
