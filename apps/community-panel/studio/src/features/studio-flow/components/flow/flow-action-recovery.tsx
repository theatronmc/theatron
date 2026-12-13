import { useTranslations } from "next-intl";
import { cn } from "@/components/ui/utils";
import { flowPageNodeSpec, type FlowActionRecoveryClass } from "@apeyron-engineering/shared-types";

export type { FlowActionRecoveryClass };

export interface FixedActionRecoverySemantics {
  class: FlowActionRecoveryClass;
  label: string;
  detail: string;
}

export type FlowControlsT = ReturnType<typeof useTranslations<"FlowControls">>;

const MESSAGE_KEY = {
  "durable-idempotent": "durableIdempotent",
  "durable-at-most-once": "durableAtMostOnce",
  ephemeral: "ephemeral",
} as const satisfies Record<FlowActionRecoveryClass, string>;

function semanticsOf(recoveryClass: FlowActionRecoveryClass, t: FlowControlsT): FixedActionRecoverySemantics {
  const key = MESSAGE_KEY[recoveryClass];
  return { class: recoveryClass, label: t(`recovery.${key}.label`), detail: t(`recovery.${key}.detail`) };
}

/** Unknown action types default to at-most-once recovery. */
export function actionRecoverySemantics(
  nodeType: string,
  t: FlowControlsT,
): FixedActionRecoverySemantics | null {
  const declaredClass = flowPageNodeSpec(nodeType)?.recoveryClass;
  if (declaredClass) return semanticsOf(declaredClass, t);
  if (!nodeType.startsWith("action.")) return null;
  if (/variable-(set|add|mutate)|story-(set|mutation)/i.test(nodeType)) {
    return semanticsOf("durable-idempotent", t);
  }
  if (/message|sound|open-gui|conversation/i.test(nodeType)) {
    return semanticsOf("ephemeral", t);
  }
  return semanticsOf("durable-at-most-once", t);
}

export function FixedActionRecoveryNotice({
  nodeType,
  className,
}: {
  nodeType: string;
  className?: string;
}) {
  const t = useTranslations("FlowControls");
  const semantics = actionRecoverySemantics(nodeType, t);
  if (!semantics) return null;
  return (
    <section
      aria-label={t("recovery.section")}
      data-action-recovery-class={semantics.class}
      className={cn("bg-surface-raised/55 space-y-1 rounded-sm px-3 py-3", className)}
    >
      <p className="text-xs font-semibold">{t("recovery.fixed", { label: semantics.label })}</p>
      <p className="text-muted-foreground text-xs leading-5">{semantics.detail}</p>
    </section>
  );
}
