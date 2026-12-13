import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * `twMerge` only knows Tailwind's own scales. Our type-role utilities (`text-label`, `text-caption`…)
 * would be read as a TEXT COLOUR and silently drop `text-muted-foreground` (or be dropped by it), and
 * `h-control-md` / `size-control-sm` would never merge with an `h-9` override. Teach it both.
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: { spacing: ["control-xs", "control-sm", "control-md", "control-lg"] },
    classGroups: {
      "font-size": [
        {
          text: [
            "display",
            "title-1",
            "title-2",
            "title-3",
            "body-lg",
            "body",
            "label",
            "caption",
            "overline",
            "mono",
          ],
        },
      ],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
