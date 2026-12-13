import type { FlowVariableSummary } from "@apeyron-engineering/shared-types";
import { storyTextToken } from "@apeyron-engineering/shared-types";
import { useTranslations } from "next-intl";
import { IconSwap } from "@apeyron-engineering/shared-components/motion";
import { useCopied } from "@/hooks/use-copied";
import { Braces, Check, Copy, Hash, List, LockKeyhole } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/components/ui/utils";

export function ReadonlyField({
  label,
  value,
  mono = false,
  locked = false,
  error,
}: {
  label: string;
  value: string;
  mono?: boolean;
  locked?: boolean;
  error?: string;
}) {
  return (
    <div className="grid gap-2 text-xs font-medium">
      <span>{label}</span>
      <div className="bg-surface-raised flex min-h-11 items-center justify-between gap-3 rounded-2xl px-4 py-2 text-sm font-normal">
        <span
          className={cn(
            "min-w-0 break-all",
            mono && "font-mono text-xs",
          )}
        >
          {value}
        </span>
        {locked ? (
          <LockKeyhole
            className="text-muted-foreground size-4 shrink-0"
            aria-hidden
          />
        ) : null}
      </div>
      {error ? <FieldError message={error} /> : null}
    </div>
  );
}

export function VariableNumberField({
  label,
  value,
  error,
  disabled = false,
  onChange,
}: {
  label: string;
  value: unknown;
  error?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="grid gap-2 text-xs font-medium">
      <span>{label}</span>
      <Input
        type="number"
        value={String(value ?? "")}
        disabled={disabled}
        onInput={(event) => onChange(event.currentTarget.value)}
      />
      {error ? <FieldError message={error} /> : null}
    </label>
  );
}

export function FieldError({ message }: { message: string }) {
  return <span className="text-destructive-text text-xs">{message}</span>;
}

export function VariableIcon({
  type,
  className = "size-4",
}: {
  type: string;
  className?: string;
}) {
  const Icon =
    type === "boolean"
      ? Check
      : type === "integer"
        ? Hash
        : type === "decimal"
          ? Braces
          : List;
  return <Icon className={cn("shrink-0", className)} aria-hidden />;
}

/** Copy the variable or external value token for use in player-facing text. */
export function StoryTokenCopyButton({ variable }: { variable: FlowVariableSummary }) {
  const t = useTranslations("FlowVariables");
  const [copied, flashCopied] = useCopied();
  const token = storyTextToken(variable.kind, variable.key);
  const printable = variable.body.type !== "boolean";
  const label = printable ? t("token.copy", { token }) : t("token.booleanReason");
  async function copy() {
    try {
      await navigator.clipboard.writeText(token);
      flashCopied();
    } catch (err) {
      console.error("Failed to copy:", err);
    }
  }
  // A wrapper keeps the tooltip reachable when the copy button is disabled.
  return (
    <span title={label} className="absolute top-4 right-4">
      <button
        type="button"
        data-story-token-copy={token}
        aria-label={label}
        disabled={!printable}
        onClick={copy}
        className="group bg-surface hover:bg-overlay focus-visible:ring-ring grid size-9 cursor-pointer place-items-center rounded-full transition-colors outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <IconSwap swapKey={copied ? "copied" : "copy"} className="shrink-0">
          {copied ? (
            <Check className="text-primary size-4" />
          ) : (
            <Copy className="text-muted-foreground group-hover:text-foreground size-4 transition-colors" />
          )}
        </IconSwap>
        <span className="sr-only" aria-live="polite">{copied ? t("token.copied") : ""}</span>
      </button>
    </span>
  );
}
