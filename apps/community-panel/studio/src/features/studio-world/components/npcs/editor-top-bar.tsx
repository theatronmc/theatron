"use client";

import Link from "@/components/navigation/guarded-link";
import { ArrowLeft, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/components/ui/utils";

export function EditorTopBar({
  icon: Icon,
  eyebrow,
  title,
  backHref,
  backLabel,
  actions,
  className,
}: {
  icon?: LucideIcon;
  eyebrow?: string;
  title: string;
  backHref?: string;
  backLabel?: string;
  actions?: React.ReactNode;
  className?: string;
}) {
  const t = useTranslations("AuthoringChrome");
  const backText = backLabel ?? t("back");
  return (
    <div
      className={cn(
        "bg-surface-raised flex h-12 shrink-0 items-center gap-3 px-3",
        className,
      )}
    >
      {backHref ? (
        <Link
          href={backHref}
          aria-label={backText}
          title={backText}
          className="mc-chip text-muted-foreground hover:text-foreground flex size-8 shrink-0 items-center justify-center transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]"
        >
          <ArrowLeft className="size-4" />
        </Link>
      ) : null}

      {Icon ? <Icon className="text-primary size-4 shrink-0" aria-hidden /> : null}

      <div className="flex min-w-0 items-baseline gap-2">
        <h1 className="truncate font-mono text-sm font-semibold">{title}</h1>
        {eyebrow ? (
          <span className="text-muted-foreground shrink-0 text-[11px] tracking-[0.18em] uppercase">
            {eyebrow}
          </span>
        ) : null}
      </div>

      {actions ? <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}
