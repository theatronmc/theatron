"use client";

import { cn } from "@/components/ui/utils";

const HUE_MIN = 118;
const HUE_MAX = 158;

// Keep these lightness and chroma limits for contrast against the initials.
const MARK_L_MIN = 0.7;
const MARK_L_MAX = 0.82;
const MARK_C = 0.14;
const MARK_TEXT_L = 0.2;

function hashServerId(id: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/** Up to two initials, retaining digits that distinguish names like “Aula 3B”. */
function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const [first = "", second = ""] = words;
  if (words.length === 1) return first.slice(0, 2).toUpperCase();
  return ((first[0] ?? "") + (second[0] ?? "")).toUpperCase();
}

export function ServerMark({
  id,
  name,
  size = 40,
  className,
}: Readonly<{
  id: string;
  name: string;
  size?: number;
  className?: string;
}>) {
  const hash = hashServerId(id);
  const spread = ((hash % 360) * 137) % 360;
  const hue = HUE_MIN + (spread / 360) * (HUE_MAX - HUE_MIN);
  const light = MARK_L_MIN + ((hash % 997) / 997) * (MARK_L_MAX - MARK_L_MIN);
  return (
    <span
      aria-hidden
      className={cn("flex shrink-0 items-center justify-center rounded-xs font-semibold", className)}
      style={{
        width: size,
        height: size,
        background: `linear-gradient(140deg, oklch(${light} ${MARK_C} ${hue}), oklch(${light - 0.08} ${MARK_C} ${hue + 14}))`,
        color: `oklch(${MARK_TEXT_L} 0.05 ${hue})`,
        fontSize: size * 0.36,
      }}
    >
      {initials(name)}
    </span>
  );
}
