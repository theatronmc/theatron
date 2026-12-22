import { Hash, Pencil, ToggleLeft } from "lucide-react";
import type { MouseEvent } from "react";
import { useTranslations } from "next-intl";
import type { StoryCondition, StoryOperand, StoryScalar } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";

export type QuestConditionT = ReturnType<typeof useTranslations<"QuestConditions">>;

export function QuestConditionSummary({
  field,
  condition,
  index,
  resourceLabels,
  onEdit,
}: Readonly<{
  field: "activation" | "completion";
  condition: StoryCondition;
  index: number;
  resourceLabels: ReadonlyMap<string, string>;
  onEdit: (event: MouseEvent<HTMLButtonElement>) => void;
}>) {
  const t = useTranslations("QuestConditions");
  const kind = conditionKind(condition);
  const KindIcon = kind === "number" ? Hash : ToggleLeft;

  return (
    <article className="bg-surface-raised/60 flex h-full min-h-28 items-center gap-3 rounded-md p-4">
      <span className="bg-primary/12 text-primary grid size-9 shrink-0 place-items-center rounded-xs">
        <KindIcon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-muted-foreground text-[11px] font-semibold uppercase tracking-[0.12em]">
            {t("conditionNumber", { number: String(index + 1).padStart(2, "0") })}
          </p>
          <span className="bg-primary/10 text-primary rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em]">
            {kind === "number" ? t("kindNumber") : t("kindBoolean")}
          </span>
        </div>
        <p className="mt-3 text-sm font-medium leading-6">{summarizeQuestCondition(condition, resourceLabels, t)}</p>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="shrink-0"
        aria-label={t(field === "activation" ? "editEntry" : "editExit", { index: String(index + 1) })}
        onClick={onEdit}
      >
        <Pencil className="size-3.5" />
      </Button>
    </article>
  );
}

function conditionKind(condition: StoryCondition): "boolean" | "number" {
  if ("right" in condition && condition.right.kind === "literal" && typeof condition.right.value === "number")
    return "number";
  if (condition.op === "not") return conditionKind(condition.condition);
  if (condition.op === "and" || condition.op === "or") {
    return condition.conditions.some((item) => conditionKind(item) === "number") ? "number" : "boolean";
  }
  return "boolean";
}

export function summarizeQuestCondition(
  condition: StoryCondition,
  resourceLabels: ReadonlyMap<string, string>,
  t: QuestConditionT,
): string {
  if (condition.op === "and") return t("allMustBeTrue", { count: condition.conditions.length });
  if (condition.op === "or") return t("oneOfMustBeTrue", { count: condition.conditions.length });
  if (condition.op === "not")
    return t("mustNotBeTrue", { summary: summarizeQuestCondition(condition.condition, resourceLabels, t) });
  if (!("left" in condition)) return t("compound");
  const left = operandLabel(condition.left, resourceLabels, t);
  const right =
    condition.right.kind === "literal"
      ? scalarLabel(condition.right.value, t)
      : operandLabel(condition.right, resourceLabels, t);
  const operator = t(`summaryOperators.${condition.op}`);
  return `“${left}” ${operator} ${right}`;
}

function operandLabel(operand: StoryOperand, resourceLabels: ReadonlyMap<string, string>, t: QuestConditionT): string {
  if (operand.kind === "variable") return resourceLabels.get(operand.variableKey) ?? operand.variableKey;
  if (operand.kind === "external") return resourceLabels.get(operand.externalKey) ?? operand.externalKey;
  return scalarLabel(operand.value, t);
}

function scalarLabel(value: StoryScalar, t: QuestConditionT): string {
  if (value === true) return t("yes");
  if (value === false) return t("no");
  return typeof value === "string" ? `“${value}”` : String(value);
}
