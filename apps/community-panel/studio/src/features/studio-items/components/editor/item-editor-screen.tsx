"use client";

import { ArrowLeft, Package } from "lucide-react";
import { PageSlide } from "@apeyron-engineering/shared-components/motion";
import { Button } from "@/components/ui/button";
import { CopyCommand } from "@/components/ui/copy-command";
import GuardedLink from "@/components/navigation/guarded-link";
import { cn } from "@/components/ui/utils";
import { OfficialCopyBadge, DroppedRecipeNotice } from "@/features/studio-items/components/official-copy";
import { useServerActionBarPlacement } from "@/components/navigation/server-save-guard";
import { ServerSaveStatus } from "@/components/layouts/server-action-bar";
import { SectionErrorBoundary } from "@/components/errors/section-error-boundary";
import type { ItemEditorInitial } from "./item-editor-initial";
import { itemFileImportActions, type ItemFileImportActions } from "./item-file-import";
import { ItemServerAssociation } from "./item-server-association";
import { AppearanceStep } from "./steps/appearance-step";
import { CraftingStep } from "./steps/crafting-step";
import { GameplayStep } from "./steps/gameplay-step";
import { useItemEditorState, type ItemEditorState } from "./use-item-editor-state";
import { useItemSave } from "./use-item-save";

export function ItemCreateScreen({ serverId }: Readonly<{ serverId: string }>) {
  return <ItemEditorScreen serverId={serverId} />;
}

export function ItemEditorScreen({ serverId, initial }: Readonly<{ serverId: string; initial?: ItemEditorInitial }>) {
  useServerActionBarPlacement("inline");
  const state = useItemEditorState(serverId, initial);
  const save = useItemSave(serverId, initial, state);
  const files = itemFileImportActions(!!initial, state);
  return (
    <SectionErrorBoundary name={state.t(initial ? "editItem" : "createItem")}>
      <ItemEditorView serverId={serverId} initial={initial} state={state} save={save} files={files} />
    </SectionErrorBoundary>
  );
}

function ItemEditorView({
  serverId,
  initial,
  state,
  save,
  files,
}: Readonly<{
  serverId: string;
  initial?: ItemEditorInitial;
  state: ItemEditorState;
  save: ReturnType<typeof useItemSave>;
  files: ItemFileImportActions;
}>) {
  const isEditing = !!initial;
  const {
    dirty,
    creationStep,
    valid,
    setCreationStep,
    crafting,
    gameplayStep,
    t,
    base,
    name,
    busy,
    mechanics,
    saved,
    craftingStep,
    saving,
    canCreate,
    error,
    stepDirection,
    locked,
  } = state;

  let submitLabel = t("createItem");
  if (isEditing) submitLabel = t("saveChanges");
  else if (creationStep !== "gameplay") submitLabel = t("continue");
  if (saving) submitLabel = isEditing ? t("saving") : t("creating");

  const stepLocked = (step: string) => {
    if (step === "crafting") return !valid;
    return step === "gameplay" && (!valid || !crafting.ready);
  };

  return (
    <section data-testid="item-create-screen" className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          if (isEditing) {
            if (dirty) void save(true).catch(() => undefined);
            return;
          }
          if (creationStep === "appearance") {
            if (valid) setCreationStep("crafting");
            return;
          }
          if (creationStep === "crafting") {
            if (valid && crafting.ready) setCreationStep("gameplay");
            return;
          }
          void save(true).catch(() => undefined);
        }}
      >
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 px-4 pt-4 lg:px-5 lg:pt-5">
          <div className="flex min-w-0 items-center gap-3">
            {creationStep !== "appearance" ? (
              <Button
                type="button"
                variant="secondary"
                size="icon"
                aria-label={gameplayStep ? t("backCrafting") : t("backAppearance")}
                onClick={() => setCreationStep(gameplayStep ? "crafting" : "appearance")}
              >
                <ArrowLeft className="size-4" />
              </Button>
            ) : (
              <Button asChild variant="secondary" size="icon">
                <GuardedLink href={base} aria-label={t("catalogAria")}>
                  <ArrowLeft className="size-4" />
                </GuardedLink>
              </Button>
            )}
            <h1 className="flex items-center gap-3 text-xl font-semibold sm:text-2xl">
              <Package className="size-6 text-primary" />
              {isEditing ? name || initial.name : t("createItem")}
            </h1>
            {isEditing && initial && (
              <>
                <code className="hidden max-w-52 truncate text-xs text-muted-foreground xl:inline">{initial.key}</code>
                <CopyCommand command={`/theatron give <player> ${initial.key} 1`} label={t("copyCommand")} />
                {initial.officialCopy && <OfficialCopyBadge copy={initial.officialCopy} />}
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            {isEditing && initial && (
              <ItemServerAssociation serverId={serverId} itemId={initial.id} archived={initial.archived ?? false} />
            )}
            {isEditing ? <ServerSaveStatus serverId={serverId} /> : null}
            <Button asChild variant="secondary" disabled={busy}>
              <GuardedLink href={base} aria-disabled={busy}>
                {t("cancel")}
              </GuardedLink>
            </Button>
            <Button
              type="submit"
              data-testid="item-submit"
              disabled={
                isEditing
                  ? !valid || !dirty || !mechanics.ready || !crafting.ready || busy || saved
                  : !valid ||
                    (craftingStep && !crafting.ready) ||
                    (gameplayStep && (!mechanics.ready || !crafting.ready)) ||
                    busy ||
                    saved
              }
            >
              {submitLabel}
            </Button>
          </div>
        </header>
        <div
          data-testid="item-create-content"
          className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 lg:overflow-hidden lg:p-5"
        >
          {!canCreate && (
            <p role="status" className="shrink-0 rounded-[28px] bg-surface px-5 py-3 text-sm text-muted-foreground">
              {isEditing ? t("adminEdit") : t("adminCreate")}
            </p>
          )}
          {error && (
            <p
              role="alert"
              className="shrink-0 rounded-[28px] bg-destructive/10 px-5 py-3 text-sm text-destructive-text"
            >
              {error}
            </p>
          )}
          {locked && initial?.droppedRecipes?.length ? (
            <DroppedRecipeNotice itemId={initial.id} dropped={initial.droppedRecipes} />
          ) : null}
          <nav
            aria-label={isEditing ? t("editItem") : t("createItem")}
            className="grid shrink-0 grid-cols-1 items-center gap-3 rounded-[28px] bg-surface px-5 py-4 sm:grid-cols-3"
          >
            {(
              [
                ["appearance", "1"],
                ["crafting", "2"],
                ["gameplay", "3"],
              ] as const
            ).map(([step, number]) => {
              const active = creationStep === step;
              const locked = stepLocked(step);
              return (
                <button
                  key={step}
                  type="button"
                  aria-current={active ? "step" : undefined}
                  disabled={busy || locked}
                  className={cn(
                    "flex items-center gap-3 rounded-md px-4 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45",
                    active ? "bg-primary/10 text-foreground" : "bg-surface-raised text-foreground hover:bg-overlay",
                  )}
                  onClick={() => setCreationStep(step)}
                >
                  <span
                    className={cn(
                      "grid size-8 shrink-0 place-items-center rounded-full text-sm font-semibold",
                      active ? "bg-primary text-primary-foreground" : "bg-overlay text-muted-foreground",
                    )}
                  >
                    {number}
                  </span>
                  <span>
                    <span className="block text-sm font-semibold">{t(`steps.${step}.label`)}</span>
                    <span className="hidden text-xs text-muted-foreground lg:block">
                      {t(`steps.${step}.description`)}
                    </span>
                  </span>
                </button>
              );
            })}
          </nav>
          <PageSlide
            pageKey={creationStep}
            direction={stepDirection}
            className="min-h-0 flex-1 grid-rows-[minmax(0,1fr)] [&>.t-page]:flex [&>.t-page]:min-h-0 [&>.t-page]:flex-col"
          >
            {creationStep === "appearance" && <AppearanceStep initial={initial} state={state} files={files} />}
            {craftingStep && <CraftingStep initial={initial} state={state} />}
            {gameplayStep && (
              <GameplayStep
                material={state.material}
                mechanics={mechanics}
                disabled={state.controls.mechanics}
                locked={locked}
                canUndo={() => state.mechanicUndoAllowed.current && !state.inFlight.current}
              />
            )}
          </PageSlide>
        </div>
      </form>
    </section>
  );
}
