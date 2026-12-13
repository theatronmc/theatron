"use client";

import type { LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "./button";
import { cn } from "@/components/ui/utils";

/**
 * The empty state, as a pattern rather than as something each screen improvises.
 *
 * Every list surface in this product needs one and none of them had one — a screen with no
 * rows currently renders as a heading over nothing, which is indistinguishable from a screen
 * that failed to load. The distinction matters most to exactly the person this product is
 * for: someone opening it for the first time, when everything is empty.
 *
 * ## Tone: what the screen is telling you
 *
 * - `neutral` — "nothing matched" / "nothing here". A quiet centred block, no call to action
 *   beyond an optional `action` (clear the filters). The default.
 * - `create` — "nothing here yet, make one". The empty state IS the button: a dashed affordance
 *   (`onClick` makes the whole block clickable) with the same radius as the "Add a server" card.
 * - `error` — "it didn't load". Same block with a destructive-tinted icon tile, `role="alert"`,
 *   and a Retry button when `onRetry` is given.
 *
 * ## Size: where it sits
 *
 * - `page` — it IS the page body or a top-level panel: generous padding, radius lg (28).
 * - `inline` — it fills a card, a table body or a tab panel: tighter padding, radius md (16), so
 *   the dashed frame follows the nesting rule (inner = outer − padding) instead of out-rounding
 *   the card around it.
 *
 * The icon lives in a tinted 44 tile (`control-md`). Pass the glyph that says what is missing:
 * a search glyph belongs only to a list that came back empty BECAUSE of a search, never to "no
 * rows yet".
 *
 * `variant="create" | "muted"` is the older spelling of `tone` and keeps working: `muted` is
 * `neutral`. `tone` wins when both are given.
 */
export type EmptyStateTone = "neutral" | "create" | "error";
export type EmptyStateSize = "inline" | "page";

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  onClick,
  onRetry,
  retryLabel,
  tone,
  size = "page",
  variant,
  className,
  "data-testid": testId,
}: {
  icon?: LucideIcon;
  title: string;
  description?: string;
  /** Rendered under the description in every tone: a real button with its own label. */
  action?: React.ReactNode;
  /** Makes the whole `create` block a button. Ignored by the other tones, which are not clickable. */
  onClick?: () => void;
  /** `error` tone only: renders a Retry button. */
  onRetry?: () => void;
  /** The Retry button's label. Defaults to "Retry". */
  retryLabel?: string;
  tone?: EmptyStateTone;
  size?: EmptyStateSize;
  /** @deprecated Use `tone`. `muted` is `neutral`. */
  variant?: "create" | "muted";
  className?: string;
  "data-testid"?: string;
}) {
  const t = useTranslations("UiEmptyState");
  const resolved: EmptyStateTone = tone ?? (variant === "create" ? "create" : "neutral");
  const inline = size === "inline";

  const content = (
    <>
      {Icon && (
        <span
          data-slot="empty-state-icon"
          className={cn(
            "size-control-md grid shrink-0 place-items-center rounded-sm",
            resolved === "error"
              ? "bg-destructive/15 text-destructive-text"
              : resolved === "create"
                ? "bg-surface-raised text-foreground"
                : "bg-surface-raised text-muted-foreground",
          )}
        >
          <Icon className="size-5" aria-hidden />
        </span>
      )}
      <div className="space-y-1">
        <p className="text-body-lg text-foreground">{title}</p>
        {description && (
          <p className="text-body text-muted-foreground mx-auto max-w-md">
            {description}
          </p>
        )}
      </div>
      {resolved === "error" && onRetry ? (
        <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
          {retryLabel ?? t("retry")}
        </Button>
      ) : null}
      {action}
    </>
  );

  const spacing = inline ? "gap-3 px-6 py-8" : "gap-4 px-6 py-16";

  if (resolved === "create") {
    const Comp = onClick ? "button" : "div";
    return (
      <Comp
        type={onClick ? "button" : undefined}
        onClick={onClick}
        data-testid={testId}
        data-tone="create"
        data-size={size}
        className={cn(
          "border-border flex w-full flex-col items-center justify-center border-2 border-dashed text-center",
          spacing,
          inline ? "rounded-md" : "rounded-lg",
          "transition-colors duration-[var(--duration-fast)] ease-[var(--ease-smooth-out)]",
          onClick && "hover:border-primary hover:bg-surface cursor-pointer",
          className,
        )}
      >
        {content}
      </Comp>
    );
  }

  return (
    <div
      data-testid={testId}
      data-tone={resolved}
      data-size={size}
      role={resolved === "error" ? "alert" : undefined}
      className={cn(
        "flex w-full flex-col items-center justify-center text-center",
        spacing,
        className,
      )}
    >
      {content}
    </div>
  );
}
