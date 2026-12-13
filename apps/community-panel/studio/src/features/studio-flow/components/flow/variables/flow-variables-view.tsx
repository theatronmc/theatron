import { NumberSubtle } from "@apeyron-engineering/shared-components/motion";
import { Database, Plus, RotateCcw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { InlineServerSaveButton } from "@/components/layouts/server-action-bar";
import { cn } from "@/components/ui/utils";
import { InspectorReveal } from "@/features/studio-flow/components/flow/inspector-reveal";
import { FlowBookSidebar } from "@/features/studio-flow/components/flow/book/flow-book-sidebar";
import { FlowSelect } from "@/features/studio-flow/components/flow/flow-select";
import type { FlowVariablesWorkspaceProps } from "@/features/studio-flow/components/flow/variables/flow-variables-workspace";
import type { FlowVariablesState } from "@/features/studio-flow/components/flow/variables/use-flow-variables-state";
import { COUNT_SLOT } from "@/features/studio-flow/components/flow/variables/inspector-header";
import { VariableCard } from "@/features/studio-flow/components/flow/variables/variable-card";
import { VariableInspector } from "@/features/studio-flow/components/flow/variables/variable-inspector";
import { newVariableDraft, resetOneDescription } from "@/features/studio-flow/components/flow/variables/variable-draft";

export function FlowVariablesView({ props, state }: { props: FlowVariablesWorkspaceProps; state: FlowVariablesState }) {
  const {
    serverId,
    book,
    projection,
    search,
    onSearch,
    onNext,
    catalogLoading = false,
    onDelete,
    selectedVariableId = null,
    detail = null,
    detailLoading = false,
    detailError = null,
    typeFilter = "",
    onTypeFilterChange,
    onSelectVariable,
    onCloseInspector,
    onReloadDetail,
    onOpenPage,
    stateReset,
  } = props;
  const {
    t, busy, dirty, setCreating, setEditing, setError, setResetError, setResetTarget, setResetOpen, error,
    conflict, reloadSelectedVariable, catalogItems, hasCatalogFilter, creating, createDraft,
    setCreateDraft, createVariable, requestTransition, selectedVariable, editing, draft, setDraft,
    saveDraft, requestDelete, deleteTarget, setDeleteTarget, mutate, resetOpen, resetTarget, resetError,
  } = state;

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-surface">
      <FlowBookSidebar
        book={book?.body ?? null}
        serverId={serverId}
        selectedPageId={null}
        dirtyPageIds={[]}
        editingDisabled
        onSelect={(pageId) => onOpenPage?.(pageId)}
        activeDestination="variables"
      />
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="bg-surface-raised flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border/50 px-4 sm:px-5">
          <div className="min-w-0">
            <p className="text-muted-foreground text-[10px] font-semibold uppercase tracking-wider">
              Flow
            </p>
            <h1 className="truncate text-base font-semibold">{t("title")}</h1>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <label className="relative hidden min-w-0 sm:block sm:w-44 md:w-48 lg:w-64">
              <span className="sr-only">{t("search.label")}</span>
              <Input
                aria-label={t("search.label")}
                placeholder={t("search.placeholder")}
                value={search}
                disabled={busy || dirty}
                onInput={(event) => onSearch(event.currentTarget.value)}
                className="h-9 bg-surface pl-9 text-sm"
              />
              <Search
                className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2"
                aria-hidden
              />
            </label>
            <FlowSelect
              ariaLabel={t("typeFilter.label")}
              value={typeFilter}
              placeholder={t("typeFilter.all")}
              className="h-9 w-44 bg-surface md:w-48 lg:w-64"
              options={[
                { value: "boolean", label: t("typeFilter.boolean") },
                { value: "integer", label: t("typeFilter.integer") },
              ]}
              onValueChange={(value) => onTypeFilterChange?.(value)}
            />
            <Button
              size="sm"
              onClick={() => {
                setCreating(true);
                setEditing(null);
                setError(null);
              }}
              disabled={busy || dirty}
            >
              <Plus /> <span className="hidden sm:inline">{t("newVariable")}</span>
            </Button>
            {stateReset ? (
              <Button
                size="sm"
                variant="glass"
                title={stateReset.unavailableReason ?? undefined}
                disabled={busy || !!stateReset.unavailableReason}
                onClick={() => {
                  setResetError(null);
                  setResetTarget(null);
                  setResetOpen(true);
                }}
              >
                <RotateCcw />{" "}
                <span className="hidden sm:inline">{t("resetStateAll")}</span>
              </Button>
            ) : null}
            <InlineServerSaveButton />
          </div>
        </header>
        <div
          className={cn(
            "absolute inset-x-4 top-16 z-30 max-w-2xl",
            error ? "pointer-events-auto" : "pointer-events-none",
          )}
        >
          {error ? (
            <p
              role="alert"
              className="text-destructive-text text-sm font-medium drop-shadow-sm"
            >
              {error}
            </p>
          ) : null}
          {conflict ? (
            <Button variant="ghost" size="sm" onClick={reloadSelectedVariable}>
              {t("reloadData")}
            </Button>
          ) : null}
        </div>
        <div className="flex min-h-0 flex-1">
          <main
            className="bg-background/40 min-w-0 flex-1 overflow-y-auto p-4 sm:p-6"
            aria-label={t("catalog.label")}
          >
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
                <p className="text-muted-foreground mt-1 text-sm">
                  {t("catalog.hint")}
                </p>
              </div>
              {catalogLoading || catalogItems.length ? (
                <p
                  role={catalogLoading ? "status" : undefined}
                  className="text-muted-foreground shrink-0 text-xs"
                >
                  {catalogLoading
                    ? t("catalog.updating")
                    : t("catalog.visible", { count: COUNT_SLOT })
                        .split(COUNT_SLOT)
                        .flatMap((part, i) => i === 0 ? [part] : [<NumberSubtle key="count" value={catalogItems.length} />, part])}
                </p>
              ) : null}
            </div>
            {!catalogItems.length ? (
              <EmptyState
                icon={Database}
                title={
                  search || typeFilter
                    ? t("empty.noneFound")
                    : t("empty.noneYet")
                }
                description={
                  search || typeFilter
                    ? t("empty.tryAnother")
                    : t("empty.createFirst")
                }
                variant={hasCatalogFilter ? "muted" : "create"}
                onClick={
                  !hasCatalogFilter ? () => setCreating(true) : undefined
                }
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
              <Button
                variant="outline"
                className="mt-5"
                disabled={busy || dirty || catalogLoading}
                onClick={onNext}
              >
                {t("catalog.loadMore")}
              </Button>
            ) : null}
          </main>
          <InspectorReveal
            open={creating || Boolean(selectedVariableId)}
            contentKey={creating ? "new" : selectedVariableId}
            className="absolute inset-y-0 right-0 z-20 md:relative"
          >
          {creating ? (
            <VariableInspector
              serverId={serverId}
              title={t("inspector.newTitle")}
              draft={createDraft}
              creating
              busy={busy}
              onDraftChange={setCreateDraft}
              onSave={() => void createVariable()}
              onCancel={() =>
                requestTransition(() => {
                  setCreating(false);
                  setCreateDraft(newVariableDraft());
                })
              }
              onClose={() =>
                requestTransition(() => {
                  setCreating(false);
                  setCreateDraft(newVariableDraft());
                })
              }
            />
          ) : selectedVariableId ? (
            <VariableInspector
              serverId={serverId}
              title={selectedVariable?.label ?? t("inspector.fallbackTitle")}
              variable={selectedVariable}
              detail={detail}
              draft={editing && draft ? draft : null}
              busy={busy}
              detailLoading={detailLoading}
              detailError={detailError}
              onDraftChange={(next) => {
                if (editing) setDraft(next);
              }}
              dirty={dirty}
              onSave={editing && draft ? saveDraft : undefined}
              onClose={() => {
                requestTransition(() => {
                  setEditing(null);
                  setDraft(null);
                  onCloseInspector?.();
                });
              }}
              onDelete={() => {
                if (detail) requestDelete(detail);
              }}
              onResetState={
                stateReset && selectedVariable?.kind === "variable"
                  ? () => {
                      setResetError(null);
                      setResetTarget({
                        key: selectedVariable.key,
                        label: selectedVariable.label,
                      });
                      setResetOpen(true);
                    }
                  : undefined
              }
              resetStateUnavailableReason={stateReset?.unavailableReason ?? null}
              onReloadDetail={onReloadDetail}
            />
          ) : null}
          </InspectorReveal>
        </div>
      </div>
      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={
          deleteTarget
            ? t("deleteDialog.title", { label: deleteTarget.label })
            : t("deleteDialog.titleFallback")
        }
        description={t("deleteDialog.description")}
        confirmLabel={t("deleteDialog.confirm")}
        onConfirm={async () => {
          if (!deleteTarget) return;
          try {
            await mutate(() => onDelete(deleteTarget));
          } catch {
            return;
          }
          setDeleteTarget(null);
          onCloseInspector?.();
        }}
      />
      {stateReset ? (
        <ConfirmDialog
          open={resetOpen}
          onOpenChange={setResetOpen}
          title={
            resetTarget
              ? t("resetDialog.titleOne", { label: resetTarget.label })
              : t("resetDialog.titleAll")
          }
          description={
            <>
              {resetTarget
                ? resetOneDescription(selectedVariable, resetTarget.key, t)
                : t("resetDialog.descriptionAll")}
              {resetError ? (
                <span role="alert" className="text-destructive-text mt-2 block">
                  {resetError}
                </span>
              ) : null}
            </>
          }
          confirmLabel={
            resetTarget ? t("resetDialog.confirmOne") : t("resetStateAll")
          }
          onConfirm={async () => {
            setResetError(null);
            const outcome = await stateReset.onReset(resetTarget);
            if (!outcome.ok) {
              setResetError(outcome.message);
              return false;
            }
            setResetOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
