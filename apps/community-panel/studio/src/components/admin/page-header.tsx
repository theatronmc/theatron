"use client";

import { BackPill } from "@/components/ui/back-pill";
import { cn } from "@/components/ui/utils";

/**
 * One page heading for every screen.
 *
 * The title is the page's `h1` at the `title-1` role (30/36/600), the description sits 4px under
 * it in `body` muted, the actions stack on the right and wrap under the title on a phone. A page
 * one level down (a release, a sub-section of the catalog) names where "back" goes with
 * `backHref` + `backLabel`: the same glass `BackPill` the server workspace wears, above the
 * title, so the title always aligns to the content edge instead of being pushed right by a
 * leading arrow.
 *
 * Titles are the plural noun the rail uses ("Staff", "Tenants", "Orders"), not "Tenant".
 * `description` is a single line of context or a count; never an instruction.
 */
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
  /** Where "back" goes. Renders the BackPill above the title. */
  backHref?: string;
  /** The destination's name ("Catalog"): the pill reads "Back to Catalog". */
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
