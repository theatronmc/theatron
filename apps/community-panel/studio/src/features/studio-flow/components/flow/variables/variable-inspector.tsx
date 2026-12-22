import type {
  CompositionComponentDetail,
  FlowVariableDetail,
  FlowVariableSummary,
} from "@apeyron-engineering/shared-types";
import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { flowBookNodeHref } from "@/features/authoring-kernel/public";
import { FlowSelect } from "@/features/studio-flow/components/flow/flow-select";
import { defaultStoryVariableBody } from "@/features/studio-flow/components/story/story-authoring-model";
import type { VariableDraft } from "@/features/studio-flow/components/flow/variables/variable-draft";
import { InspectorHeader } from "@/features/studio-flow/components/flow/variables/inspector-header";
import { VariableIcon } from "@/features/studio-flow/components/flow/variables/fields";
import { hasGeneratedOrigin } from "@/features/studio-flow/components/flow/variables/variable-model";
import { VariableForm } from "@/features/studio-flow/components/flow/variables/variable-form";

export function VariableInspector({
  serverId,
  title,
  variable,
  detail,
  draft,
  creating = false,
  busy,
  detailLoading = false,
  detailError = null,
  dirty = true,
  onDraftChange,
  onSave,
  onCancel,
  onClose,
  onDelete,
  onResetState,
  resetStateUnavailableReason = null,
  onReloadDetail,
}: Readonly<{
  serverId: string;
  title: string;
  variable?: CompositionComponentDetail | FlowVariableSummary | null;
  detail?: FlowVariableDetail | null;
  draft: VariableDraft | null;
  creating?: boolean;
  busy: boolean;
  detailLoading?: boolean;
  detailError?: Error | null;
  dirty?: boolean;
  onDraftChange: (draft: VariableDraft) => void;
  onSave?: () => void | Promise<void>;
  onCancel?: () => void;
  onClose: () => void;
  onDelete?: () => void;
  onResetState?: () => void;
  resetStateUnavailableReason?: string | null;
  onReloadDetail?: () => void;
}>) {
  const t = useTranslations("FlowVariables");
  return (
    <aside
      className="bg-surface/80 flex h-full w-full flex-col gap-5 overflow-y-auto p-5"
      aria-label={creating ? t("inspector.createLabel") : t("inspector.editLabel", { title })}
    >
      <InspectorHeader
        title={creating ? t("inspector.newTitle") : title}
        eyebrow={
          (draft?.kind ?? variable?.kind) === "external-value"
            ? t("inspector.eyebrowExternal")
            : t("inspector.eyebrowVariable")
        }
        icon={
          creating ? <Plus className="size-4" aria-hidden /> : <VariableIcon type={String(variable?.body.type ?? "")} />
        }
        external={(draft?.kind ?? variable?.kind) === "external-value"}
        onClose={onClose}
        onDelete={!creating ? onDelete : undefined}
        deleteDisabled={busy || !variable || !detail || hasGeneratedOrigin(variable.authoringMetadata)}
        deleteLabel={variable ? t("inspector.deleteLabel", { label: variable.label }) : t("inspector.deleteFallback")}
        onResetState={!creating ? onResetState : undefined}
        resetStateDisabled={busy || !variable || !!resetStateUnavailableReason}
        resetStateLabel={variable ? t("inspector.resetLabel", { label: variable.label }) : t("inspector.resetFallback")}
        resetStateTitle={resetStateUnavailableReason ?? undefined}
      />
      <div className="space-y-5">
        {detail?.origin ? (
          <div className="bg-primary/10 rounded-xs p-4 text-sm">
            <p className="font-semibold">{t("inspector.managedByObjective")}</p>
            <Link
              className="text-primary mt-1 inline-block underline"
              href={flowBookNodeHref(
                `/workspace/servers/${serverId}/studio/flow`,
                detail.origin.pageId,
                detail.origin.chapterId,
                detail.origin.nodeId,
              )}
            >
              {detail.origin.nodeLabel}
            </Link>
          </div>
        ) : null}
        {detailLoading && !draft ? (
          <p className="text-muted-foreground py-8 text-sm">{t("inspector.loadingDetails")}</p>
        ) : null}
        {detailError && !draft ? (
          <div role="alert" className="space-y-3 py-4 text-sm">
            <p className="text-destructive-text">{t("inspector.loadFailed")}</p>
            <Button variant="outline" size="sm" onClick={onReloadDetail}>
              {t("inspector.tryAgain")}
            </Button>
          </div>
        ) : null}
        {draft ? (
          <>
            {creating ? (
              <label className="mb-5 grid gap-2 text-xs font-medium">
                <span>{t("sources.label")}</span>
                <FlowSelect
                  ariaLabel={t("sources.label")}
                  value={draft.kind}
                  disabled={busy}
                  options={[
                    { value: "variable", label: t("sources.variable") },
                    { value: "external-value", label: t("sources.external") },
                  ]}
                  onValueChange={(kind) =>
                    onDraftChange(
                      kind === "external-value"
                        ? {
                            label: draft.label,
                            kind,
                            body: {
                              type: draft.body.type === "enum" ? "boolean" : draft.body.type,
                              scope: draft.body.scope,
                              publicAlias: "pending",
                              papiToken: "",
                            },
                          }
                        : {
                            label: draft.label,
                            kind: "variable",
                            body: defaultStoryVariableBody(draft.body.type, draft.body.scope),
                          },
                    )
                  }
                />
              </label>
            ) : null}
            <VariableForm
              draft={draft}
              creating={creating}
              generated={!!variable && hasGeneratedOrigin(variable.authoringMetadata)}
              busy={busy}
              dirty={dirty}
              onChange={onDraftChange}
              onSave={onSave}
              onCancel={onCancel}
            />
          </>
        ) : null}
      </div>
    </aside>
  );
}
