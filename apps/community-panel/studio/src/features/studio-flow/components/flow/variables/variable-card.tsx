import type { FlowVariableSummary } from "@apeyron-engineering/shared-types";
import { type CSSProperties } from "react";
import { useTranslations } from "next-intl";
import { Flag, Globe, Plug, User } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/components/ui/utils";
import { type FlowVariablesT } from "@/features/studio-flow/components/flow/external-variable-form";
import { typeLabel } from "@/features/studio-flow/components/flow/variables/variable-model";
import { VariableIcon, StoryTokenCopyButton } from "@/features/studio-flow/components/flow/variables/fields";

export function VariableCard({
  variable,
  index,
  selected,
  onSelect,
}: {
  variable: FlowVariableSummary;
  index: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const t = useTranslations("FlowVariables");
  const external = variable.kind === "external-value";
  const type = String(variable.body.type);
  const server = variable.body.scope === "server";
  const ScopeIcon = server ? Globe : User;
  return (
    <article
      data-variable-card
      data-variable-source={external ? "external" : "internal"}
      style={{ "--stagger-index": index } as CSSProperties}
      className={cn(
        "group bg-surface-raised/96 relative min-w-0 rounded-[24px] shadow-lg transition-[background-color,box-shadow]",
        selected
          ? "bg-surface-raised ring-primary/35 shadow-xl ring-2"
          : "hover:bg-surface-raised",
      )}
    >
      <button
        type="button"
        data-variable-type={type}
        className="focus-visible:ring-ring flex w-full items-start gap-3 rounded-[24px] p-4 pr-16 text-left outline-none focus-visible:ring-2"
        aria-label={t("card.select", {
          label: variable.label,
          type: typeLabel(type, t),
        })}
        aria-pressed={selected}
        onClick={onSelect}
      >
        <span
          data-variable-icon
          className={cn(
            "grid size-11 shrink-0 place-items-center rounded-[16px]",
            external
              ? "bg-flow-trigger/15 text-flow-trigger"
              : "bg-primary/14 text-primary",
          )}
        >
          <VariableIcon type={type} className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-base font-semibold">
              {variable.label}
            </span>
            {external ? (
              <Badge className="shrink-0">
                {t("card.external")}
              </Badge>
            ) : null}
          </span>
          <span className="text-muted-foreground mt-2 flex min-w-0 items-center gap-3 overflow-hidden text-xs">
            <span className="flex min-w-0 items-center gap-1">
              <ScopeIcon className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">
                {server ? t("card.shared") : t("card.perPlayer")}
              </span>
            </span>
            <span className="flex min-w-0 items-center gap-1">
              {external ? (
                <Plug className="size-3.5 shrink-0" aria-hidden />
              ) : (
                <Flag className="size-3.5 shrink-0" aria-hidden />
              )}
              <span className="truncate">{variableValueFact(variable, t)}</span>
            </span>
          </span>
        </span>
      </button>
      <StoryTokenCopyButton variable={variable} />
    </article>
  );
}

export function variableValueFact(variable: FlowVariableSummary, t: FlowVariablesT): string {
  const body = variable.body as { initialValue?: unknown; papiToken?: unknown };
  if (variable.kind === "external-value") return String(body.papiToken ?? "");
  const initial = body.initialValue;
  if (typeof initial === "boolean") {
    return t("card.startsAt", { value: initial ? t("yes") : t("no") });
  }
  if (initial === undefined || initial === null || initial === "") {
    return t("card.noInitial");
  }
  return t("card.startsAt", { value: String(initial) });
}
