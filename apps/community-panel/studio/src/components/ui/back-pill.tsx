"use client";

import Link from "@/components/navigation/guarded-link";
import { ChevronLeft, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/components/ui/utils";
import { useSound } from "@apeyron-engineering/shared-components/sound-provider";

/**
 * A mobile-only "back" pill: glass (the SAME translucent surface as the mobile app bar /
 * `BottomBar`), fully rounded, no border. Below `lg` the rail is hidden and the bottom bar is
 * scoped to the current server, so a phone has no one-tap way back UP the tree — this is it.
 *
 * It STICKS to the top of the scroll area on the way up (`position: sticky`) but reserves NO
 * vertical space: a zero-height sticky wrapper carries an absolutely-positioned pill, so it floats
 * over the top-left corner instead of pushing content — a full-bleed hero that pulls itself to the
 * top with a negative margin is left untouched. It aligns to the content's own left edge because
 * it is mounted inside the padded content column, next to the cards it sits above.
 *
 * Atomic and route-agnostic: it knows only a destination `href` and a `label`. Mount it ONCE, as
 * the FIRST child of an area's content (e.g. the server workspace layout renders
 * `<BackPill href="/admin" label="Admin" />`). A card-first screen should add a little mobile
 * top padding so its first card clears the floating pill; a full-bleed screen needs nothing.
 */
export function BackPill({
  href,
  label,
  icon: Icon = ChevronLeft,
  inline = false,
  className,
}: Readonly<{
  /** Where a tap goes. */
  href: string;
  /** The visible text, and the accessible destination name. */
  label: string;
  /** The leading glyph; a back chevron by default. */
  icon?: LucideIcon;
  /** Render in normal document flow instead of mobile floating navigation. */
  inline?: boolean;
  className?: string;
}>) {
  const { play } = useSound();
  const t = useTranslations("UiBackPill");

  const link = (
    <Link
      href={href}
      aria-label={t("backTo", { label })}
      onPointerEnter={() => play("hover")}
      onClick={() => play("click")}
      className={cn(
        "glass pointer-events-auto inline-flex items-center gap-1 rounded-full py-2 pr-4 pl-2.5",
        "text-muted-foreground text-sm font-medium",
        "transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)] hover:text-foreground",
        !inline && "absolute top-0 left-0",
        className,
      )}
    >
      <Icon className="size-5 shrink-0" aria-hidden />
      {label}
    </Link>
  );

  if (inline) return link;
  // Zero-height sticky anchor: sticks on scroll, reserves no space (so it never breaks a
  // breakout hero). `pointer-events-none` so the invisible box never eats a tap meant for the
  // content beneath it; the pill itself opts back in.
  return (
    <div className="pointer-events-none sticky top-[calc(env(safe-area-inset-top)+0.5rem)] z-40 h-0 lg:hidden">
      {link}
    </div>
  );
}
