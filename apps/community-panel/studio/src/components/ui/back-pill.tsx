"use client";

import Link from "@/components/navigation/guarded-link";
import { ChevronLeft, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/components/ui/utils";
import { useSound } from "@apeyron-engineering/shared-components/sound-provider";

const FLOATING_PILL_CLASS = "absolute top-0 left-0";
const STICKY_ANCHOR_CLASS = "pointer-events-none sticky top-[calc(env(safe-area-inset-top)+0.5rem)] z-40 h-0 lg:hidden";

export function BackPill({
  href,
  label,
  icon: Icon = ChevronLeft,
  inline = false,
  className,
}: Readonly<{
  href: string;
  label: string;
  icon?: LucideIcon;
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
        !inline && FLOATING_PILL_CLASS,
        className,
      )}
    >
      <Icon className="size-5 shrink-0" aria-hidden />
      {label}
    </Link>
  );

  if (inline) return link;
  return <div className={STICKY_ANCHOR_CLASS}>{link}</div>;
}
