"use client";

import { BackPill } from "@/components/ui/back-pill";
import { cn } from "@/components/ui/utils";

export function PageHeader({
  title,
  description,
  actions,
  backHref,
  backLabel,
  className,
}: Readonly<{
  title: string;
  description?: string;
  actions?: React.ReactNode;
  backHref?: string;
  backLabel?: string;
  className?: string;
}>) {
  return (
    <header data-slot="page-header" className={cn("flex flex-col gap-3 pb-2", className)}>
      {backHref ? (
        <div>
          <BackPill inline href={backHref} label={backLabel ?? "previous page"} />
        </div>
      ) : null}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h1 className="text-title-1 truncate">{title}</h1>
          {description ? <p className="text-body text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  );
}
