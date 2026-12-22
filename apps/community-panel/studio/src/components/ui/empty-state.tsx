"use client";

import { CircleAlert, Hourglass, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { IconSwap, SuccessCheck } from "@apeyron-engineering/shared-components/motion";
import { Button } from "./button";
import { cn } from "@/components/ui/utils";

/**
 * The empty state, as a pattern rather than as something each screen improvises — and the one
 * shape every SYSTEM state takes too: a result, a wait, a failure, nothing to show.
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
 * - `info` — a calm fact: nothing on sale yet, nothing matched, a purchase refunded. A blue disc.
 * - `success` — it worked. A teal disc whose check draws itself (pass no `icon` for the check),
 *   `role="status"`.
 * - `progress` — it is happening and the page will update by itself: installing, waiting for a
 *   payment. A blue disc with an arc turning around it, `role="status"`. Only for a wait that
 *   ends on its own; a wait the person must retry is `info`.
 * - `warning` — it did not work, and it is not this product's fault: a store out of reach, a
 *   checkout that expired. A yellow disc, `role="status"`; Retry when `onRetry` is given.
 * - `error` — it failed. A red disc, `role="alert"`, and Retry when `onRetry` is given.
 *
 * Each tone's choices are one record (`TONES`). The title is the `body-lg` role in every tone, the
 * empty-state title of the type scale. The colours are the status tokens (`status-online`,
 * `status-info`, `status-warning`, `destructive`) at 15% under the glyph at full strength.
 * `info`, `warning`, `error` and `progress` bring a glyph of their own when none is passed.
 *
 * ## Size: where it sits
 *
 * - `page` — it IS the page body or a top-level panel: generous padding, radius lg (28). A
 *   system state (any tone but `neutral` and `create`) sits on a glass panel there, with its
 *   disc at 52 (`control-lg`). The panel parts from the page by its fill alone, with no border.
 * - `inline` — it fills a card, a table body or a tab panel: tighter padding, radius md (16), so
 *   the dashed frame follows the nesting rule (inner = outer − padding) instead of out-rounding
 *   the card around it. No panel; the disc is 44 (`control-md`).
 *
 * `fill` makes a page-sized state take the rest of the page's height and centre in it, instead
 * of sitting under the header: the page's column (`WorkspacePresentation`) turns into a flex
 * column while one is shown, and each wrapper between the two needs `flex-1`.
 *
 * ## Motion
 *
 * The block rises in once; a new title or description rises in again, and the disc cross-fades
 * to its new glyph (`IconSwap`), so a wait that turns into a result reads as one place changing.
 * Under reduced motion all of it is still: the check is drawn, the arc stands.
 *
 * The glyph is what is missing or what happened: a search glyph belongs only to a list that came
 * back empty BECAUSE of a search, never to "no rows yet".
 *
 * `variant="create" | "muted"` is the older spelling of `tone` and keeps working: `muted` is
 * `neutral`. `tone` wins when both are given.
 */
export type EmptyStateTone = "neutral" | "create" | "info" | "success" | "progress" | "warning" | "error";
export type EmptyStateSize = "inline" | "page";

/**
 * Everything a tone decides, in one place: its disc's fill and glyph colour, the glyph it brings
 * when none is passed, the role it is announced with, whether it offers Retry, whether it sits on a
 * panel on a page, and the disc's motion (the check that draws itself, the arc that turns).
 */
interface ToneRecord {
  disc: string;
  glyph?: LucideIcon;
  role?: "status" | "alert";
  retry?: true;
  panel?: true;
  motion?: "check" | "arc";
}

const TONES: Record<EmptyStateTone, ToneRecord> = {
  neutral: { disc: "bg-surface-raised text-muted-foreground" },
  create: { disc: "bg-surface-raised text-foreground" },
  info: { disc: "bg-status-info/15 text-status-info", glyph: Info, panel: true },
  success: { disc: "bg-status-online/15 text-status-online", role: "status", panel: true, motion: "check" },
  progress: { disc: "bg-status-info/15 text-status-info", glyph: Hourglass, role: "status", panel: true, motion: "arc" },
  warning: { disc: "bg-status-warning/15 text-status-warning", glyph: TriangleAlert, role: "status", retry: true, panel: true },
  error: { disc: "bg-destructive/15 text-destructive-text", glyph: CircleAlert, role: "alert", retry: true, panel: true },
};

export function EmptyState({
  icon,
  title,
  description,
  action,
  onClick,
  onRetry,
  retryLabel,
  tone,
  size = "page",
  fill = false,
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
  /** `error` and `warning` tones only: renders a Retry button. */
  onRetry?: () => void;
  /** The Retry button's label. Defaults to "Retry". */
  retryLabel?: string;
  tone?: EmptyStateTone;
  size?: EmptyStateSize;
  /** Page size only: takes the rest of the page's height and centres in it. */
  fill?: boolean;
  /** @deprecated Use `tone`. `muted` is `neutral`. */
  variant?: "create" | "muted";
  className?: string;
  "data-testid"?: string;
}) {
  const t = useTranslations("UiEmptyState");
  const resolved: EmptyStateTone = tone ?? (variant === "create" ? "create" : "neutral");
  const record = TONES[resolved];
  const inline = size === "inline";
  const panel = !inline && Boolean(record.panel);
  const filling = fill && !inline;

  const text = (
    <div className="space-y-1">
      <p className="text-body-lg text-foreground">{title}</p>
      {description && <p className="text-body text-muted-foreground mx-auto max-w-md text-balance">{description}</p>}
    </div>
  );
  const retry =
    record.retry && onRetry ? (
      <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
        {retryLabel ?? t("retry")}
      </Button>
    ) : null;

  const content = (
    <>
      <StateDisc record={record} tone={resolved} icon={icon} large={panel} />
      {/* Keyed by what it says, so a state that changes in place rises in again. */}
      <div
        key={`${title}\u0000${description ?? ""}`}
        className={cn("flex flex-col items-center", inline ? "gap-3" : "gap-4", panel && "animate-rise-in")}
      >
        {text}
        {retry}
        {action}
      </div>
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
        data-fill={filling ? "page" : undefined}
        className={cn(
          "border-border flex w-full flex-col items-center justify-center border-2 border-dashed text-center",
          spacing,
          inline ? "rounded-md" : "rounded-lg",
          filling && "flex-1",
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
      data-fill={filling ? "page" : undefined}
      role={record.role}
      className={cn(
        "flex w-full flex-col items-center justify-center text-center",
        panel ? "px-0 py-8" : spacing,
        filling && "flex-1",
        className,
      )}
    >
      {panel ? (
        <div
          data-slot="empty-state-panel"
          className="glass animate-rise-in flex w-full max-w-lg flex-col items-center gap-4 rounded-lg px-6 py-10 sm:px-10"
        >
          {content}
        </div>
      ) : (
        content
      )}
    </div>
  );
}

/**
 * The state's disc: its glyph on its tone, cross-faded when either changes. `progress` turns an arc
 * around it; `success` without a glyph draws its check. No halo, ring or glow: the
 * tinted fill is the whole treatment.
 */
function StateDisc({ record, tone, icon, large }: { record: ToneRecord; tone: EmptyStateTone; icon?: LucideIcon; large: boolean }) {
  const Icon = icon ?? record.glyph;
  const check = record.motion === "check" && !icon;
  if (!Icon && !check) return null;
  const glyph = large ? "size-6" : "size-5";
  const key = check ? "check" : `${tone}:${Icon?.displayName ?? Icon?.name ?? ""}`;
  return (
    <span
      data-slot="empty-state-icon"
      aria-hidden
      className={cn(
        "relative grid shrink-0 place-items-center rounded-full",
        "transition-colors duration-[var(--duration-fast)] ease-[var(--ease-smooth-out)]",
        large ? "size-control-lg" : "size-control-md",
        record.disc,
      )}
    >
      {record.motion === "arc" ? (
        <span
          data-slot="empty-state-progress"
          className="absolute -inset-1 animate-spin rounded-full border-2 border-transparent border-t-current motion-reduce:animate-none"
        />
      ) : null}
      <IconSwap swapKey={key}>
        {/* The check's 48-unit box is mostly margin: drawn at 32 it matches a 24 glyph's weight. */}
        {check ? <SuccessCheck size={large ? 32 : 28} /> : Icon ? <Icon className={glyph} /> : null}
      </IconSwap>
    </span>
  );
}
