import { type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { RotateCcw, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/utils";

export const COUNT_SLOT = "\u0001";

export function InspectorHeader({
  title,
  eyebrow,
  icon,
  external = false,
  onClose,
  onDelete,
  deleteDisabled = false,
  deleteLabel,
  onResetState,
  resetStateDisabled = false,
  resetStateLabel,
  resetStateTitle,
}: {
  title: string;
  eyebrow: string;
  icon?: ReactNode;
  external?: boolean;
  onClose: () => void;
  onDelete?: () => void;
  deleteDisabled?: boolean;
  deleteLabel: string;
  onResetState?: () => void;
  resetStateDisabled?: boolean;
  resetStateLabel: string;
  resetStateTitle?: string;
}) {
  const t = useTranslations("FlowVariables");
  return (
    <header className="flex shrink-0 items-start gap-3 pb-4">
      <span
        className={cn(
          "grid size-10 shrink-0 place-items-center rounded-xs",
          external
            ? "bg-flow-trigger text-flow-trigger-foreground"
            : "bg-primary/15 text-primary",
        )}
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-muted-foreground text-[10px] font-semibold uppercase tracking-wider">
          {eyebrow}
        </p>
        <h2 className="truncate text-base font-semibold leading-8">{title}</h2>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {onResetState ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={resetStateLabel}
            title={resetStateTitle}
            disabled={resetStateDisabled}
            onClick={onResetState}
          >
            <RotateCcw />
          </Button>
        ) : null}
        {onDelete ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={deleteLabel}
            disabled={deleteDisabled}
            onClick={onDelete}
          >
            <Trash2 />
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("inspector.close")}
          onClick={onClose}
        >
          <X />
        </Button>
      </div>
    </header>
  );
}
