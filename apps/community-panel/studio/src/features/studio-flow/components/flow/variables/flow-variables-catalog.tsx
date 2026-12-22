import { NumberSubtle } from "@apeyron-engineering/shared-components/motion";
import { Database, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import type { FlowVariablesWorkspaceProps } from "@/features/studio-flow/components/flow/variables/flow-variables-workspace";
import type { FlowVariablesState } from "@/features/studio-flow/components/flow/variables/use-flow-variables-state";
import { COUNT_SLOT } from "@/features/studio-flow/components/flow/variables/inspector-header";
import { VariableCard } from "@/features/studio-flow/components/flow/variables/variable-card";

export function FlowVariablesCatalog({
  props,
  state,
}: Readonly<{
  props: FlowVariablesWorkspaceProps;
  state: FlowVariablesState;
}>) {
  const {
    search,
    onSearch,
    onNext,
    catalogLoading = false,
    projection,
    selectedVariableId = null,
    typeFilter = "",
    onSelectVariable,
  } = props;
  const { t, busy, dirty, setCreating, catalogItems, hasCatalogFilter } = state;
  return (
    <main className="bg-background/40 min-w-0 flex-1 overflow-y-auto p-4 sm:p-6" aria-label={t("catalog.label")}>
      <div className="mb-4 flex items-center gap-2 sm:hidden">
        <Input
          aria-label={t("search.label")}
          placeholder={t("search.placeholder")}
          value={search}
          disabled={busy || dirty}
          onInput={(event) => onSearch(event.currentTarget.value)}
        />
      </div>
      <div className="mb-6 flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold">{t("catalog.heading")}</h2>
          <p className="text-muted-foreground mt-1 text-sm">{t("catalog.hint")}</p>
        </div>
        {catalogLoading || catalogItems.length ? (
          <p role={catalogLoading ? "status" : undefined} className="text-muted-foreground shrink-0 text-xs">
            {catalogLoading
              ? t("catalog.updating")
              : t("catalog.visible", { count: COUNT_SLOT })
                  .split(COUNT_SLOT)
                  .flatMap((part, i) =>
                    i === 0 ? [part] : [<NumberSubtle key="count" value={catalogItems.length} />, part],
                  )}
          </p>
        ) : null}
      </div>
      {!catalogItems.length ? (
        <EmptyState
          icon={Database}
          title={search || typeFilter ? t("empty.noneFound") : t("empty.noneYet")}
          description={search || typeFilter ? t("empty.tryAnother") : t("empty.createFirst")}
          tone={hasCatalogFilter ? "neutral" : "create"}
          onClick={!hasCatalogFilter ? () => setCreating(true) : undefined}
          action={
            !hasCatalogFilter ? (
              <Button onClick={() => setCreating(true)}>
                <Plus /> {t("empty.create")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="stagger-children grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {catalogItems.map(({ variable }, index) => (
            <VariableCard
              key={variable.id}
              index={index}
              variable={variable}
              selected={variable.id === selectedVariableId}
              onSelect={() => onSelectVariable?.(variable.id)}
            />
          ))}
        </div>
      )}
      {projection.nextCursor ? (
        <Button variant="outline" className="mt-5" disabled={busy || dirty || catalogLoading} onClick={onNext}>
          {t("catalog.loadMore")}
        </Button>
      ) : null}
    </main>
  );
}
