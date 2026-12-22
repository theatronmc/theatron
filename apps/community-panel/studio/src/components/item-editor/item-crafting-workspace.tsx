"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type SetStateAction } from "react";
import { ArrowRight, CircleAlert, LoaderCircle, Minus, PackagePlus, Plus, RefreshCw, Trash2 } from "lucide-react";
import {
  GUIDED_ITEM_RECIPE_ID,
  normalizeGuidedItemRecipe,
  type ContentRecipe,
  type GuidedItemRecipe,
  type GuidedItemRecipeDiagnostic,
  type GuidedItemRecipePreflightResult,
  type RecipeIngredient,
} from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/components/ui/utils";
import { useApi } from "@/lib/api-client";
import { useTranslations } from "next-intl";
import { useServerItemRefs } from "@/api/item-references";
import { ItemPicker } from "@/components/minecraft/item-picker";
import { buildItemCatalogue, type Pickable } from "@/components/minecraft/item-catalogue";
import { MinecraftItemIcon } from "@/components/minecraft/minecraft-item-icon";

const GRID_SIZE = 9;
const SYMBOLS = "ABCDEFGHI";
const CRAFTING_CELL_MIME = "application/x-theatron-crafting-cell";
type Grid = Array<string | null>;

export function useItemCraftingRecipe({
  serverId,
  itemId,
  itemKey,
  initial,
  maxStackSize,
}: {
  serverId: string | null;
  itemId?: string;
  itemKey?: string;
  initial: ContentRecipe[];
  maxStackSize: number;
}) {
  const t = useTranslations("ItemCrafting");
  const api = useApi();
  const serverRefs = useServerItemRefs(serverId ?? undefined);
  // No server, nothing to fetch: the catalogue is the vanilla one and never pending.
  const refs =
    serverId === null ? { data: undefined, isPending: false, isError: false, refetch: serverRefs.refetch } : serverRefs;
  const initialShaped = initial.find(
    (recipe): recipe is Extract<ContentRecipe, { type: "shaped" }> =>
      recipe.id === "crafting" && recipe.type === "shaped",
  );
  const preservedRecipes = useRef(
    initial.filter((recipe) => !(recipe.id === GUIDED_ITEM_RECIPE_ID && recipe.type === "shaped")),
  ).current;
  const initialDraft = useRef(recipeToDraft(initialShaped)).current;
  const [enabled, setEnabled] = useState(!!initialShaped);
  const [grid, setGrid] = useState<Grid>(initialDraft.grid);
  const [resultAmount, setResultAmount] = useState(initialDraft.resultAmount);
  const [diagnostics, setDiagnostics] = useState<GuidedItemRecipeDiagnostic[]>([]);
  const [status, setStatus] = useState<"idle" | "checking" | "valid" | "invalid" | "error">(
    initialShaped ? "idle" : "valid",
  );
  const sequence = useRef(0);
  const verifiedSignature = useRef<string | null>(initialShaped ? null : "disabled");
  const catalogue = useMemo(
    () => buildItemCatalogue(refs.data).filter((item) => item.key !== itemKey),
    [itemKey, refs.data],
  );
  const byKey = useMemo(() => new Map(catalogue.map((item) => [item.key, item])), [catalogue]);
  const safeMaxStackSize = Math.max(1, Math.min(64, Math.trunc(maxStackSize) || 1));
  const clampedAmount = Math.max(1, Math.min(safeMaxStackSize, resultAmount));
  const recipe = useMemo(
    () => (enabled ? gridToRecipe(grid, clampedAmount, byKey) : null),
    [byKey, clampedAmount, enabled, grid],
  );
  const missingKeys = useMemo(
    () =>
      refs.isPending || refs.isError
        ? []
        : [...new Set(grid.filter((key): key is string => !!key && !key.startsWith("minecraft:") && !byKey.has(key)))],
    [byKey, grid, refs.isError, refs.isPending],
  );
  const selfReference = !!itemKey && grid.includes(itemKey);
  const empty = enabled && !grid.some(Boolean);
  const localDiagnostics = useMemo<GuidedItemRecipeDiagnostic[]>(() => {
    if (!enabled) return [];
    if (refs.isError)
      return [
        {
          code: "item.recipe.verification-unavailable",
          path: "recipe",
          message: t("diag.verificationUnavailable"),
        },
      ];
    if (empty) return [{ code: "item.recipe.empty", path: "recipe", message: t("diag.empty") }];
    if (selfReference)
      return [{ code: "item.recipe.self-reference", path: "recipe", message: t("diag.selfReference") }];
    if (missingKeys.length)
      return [
        {
          code: "item.recipe.ingredient-unavailable",
          path: "recipe",
          message: serverId === null ? t("diag.officialIngredients") : t("diag.customUnavailable"),
        },
      ];
    if (resultAmount !== clampedAmount)
      return [
        {
          code: "item.recipe.result-capacity",
          path: "recipe.resultAmount",
          message: t("diag.resultCapacity", { max: safeMaxStackSize }),
        },
      ];
    return [];
  }, [
    clampedAmount,
    empty,
    enabled,
    missingKeys.length,
    refs.isError,
    resultAmount,
    safeMaxStackSize,
    selfReference,
    serverId,
    t,
  ]);
  const requestSignature = JSON.stringify({ recipe, maxStackSize: safeMaxStackSize });

  const invalidate = useCallback(() => {
    sequence.current++;
    verifiedSignature.current = null;
    setStatus("checking");
  }, []);
  const updateEnabled = useCallback((value: boolean) => {
    sequence.current++;
    verifiedSignature.current = value ? null : "disabled";
    setStatus(value ? "checking" : "valid");
    if (!value) setDiagnostics([]);
    setEnabled(value);
  }, []);
  const updateGrid = useCallback(
    (value: SetStateAction<Grid>) => {
      invalidate();
      setGrid(value);
    },
    [invalidate],
  );
  const updateResultAmount = useCallback(
    (value: SetStateAction<number>) => {
      invalidate();
      setResultAmount(value);
    },
    [invalidate],
  );

  const verify = useCallback(async () => {
    if (!enabled) {
      verifiedSignature.current = "disabled";
      setDiagnostics([]);
      setStatus("valid");
      return true;
    }
    if (!recipe || localDiagnostics.length || refs.isPending || refs.isError) {
      setDiagnostics(localDiagnostics);
      setStatus(refs.isError ? "error" : "invalid");
      return false;
    }
    const current = ++sequence.current;
    if (serverId === null) {
      // Nothing server-side to check against: the local rules above are the whole verification.
      setDiagnostics([]);
      verifiedSignature.current = requestSignature;
      setStatus("valid");
      return true;
    }
    setStatus("checking");
    setDiagnostics([]);
    try {
      const result = await api<GuidedItemRecipePreflightResult>(
        `/api/tenants/authoring/servers/${serverId}/item-recipes/preflight`,
        {
          method: "POST",
          body: JSON.stringify({
            ...(itemId ? { itemId } : {}),
            recipe,
            maxStackSize: safeMaxStackSize,
          }),
        },
      );
      if (current !== sequence.current) return false;
      setDiagnostics(result.diagnostics);
      verifiedSignature.current = result.valid ? requestSignature : null;
      setStatus(result.valid ? "valid" : "invalid");
      return result.valid;
    } catch {
      if (current !== sequence.current) return false;
      setDiagnostics([
        {
          code: "item.recipe.verification-unavailable",
          path: "recipe",
          message: t("diag.checkUnavailable"),
        },
      ]);
      setStatus("error");
      return false;
    }
  }, [
    api,
    enabled,
    itemId,
    localDiagnostics,
    recipe,
    refs.isError,
    refs.isPending,
    requestSignature,
    safeMaxStackSize,
    serverId,
    t,
  ]);

  useEffect(() => {
    sequence.current++;
    if (!enabled) {
      setDiagnostics([]);
      setStatus("valid");
      return;
    }
    if (refs.isPending) {
      setStatus("checking");
      return;
    }
    if (!recipe || localDiagnostics.length) {
      setDiagnostics(localDiagnostics);
      setStatus(refs.isError ? "error" : "invalid");
      return;
    }
    setStatus("checking");
    const timer = setTimeout(() => void verify(), 300);
    return () => clearTimeout(timer);
  }, [enabled, localDiagnostics, recipe, refs.isError, refs.isPending, requestSignature, verify]);

  useEffect(() => {
    if (resultAmount !== clampedAmount) updateResultAmount(clampedAmount);
  }, [clampedAmount, resultAmount, updateResultAmount]);

  // The saved recipe the draft compares against; `rebase` moves it after a save that did not remount the editor.
  const [initialSignature, setInitialSignature] = useState(() =>
    JSON.stringify({
      enabled: !!initialShaped,
      grid: initialDraft.grid,
      resultAmount: initialDraft.resultAmount,
    }),
  );
  const currentSignature = JSON.stringify({ enabled, grid, resultAmount: clampedAmount });

  return {
    enabled,
    setEnabled: updateEnabled,
    grid,
    setGrid: updateGrid,
    resultAmount: clampedAmount,
    setResultAmount: updateResultAmount,
    catalogue,
    byKey,
    refsPending: refs.isPending,
    refsUnavailable: refs.isError,
    maxStackSize: safeMaxStackSize,
    missingKeys,
    diagnostics,
    status,
    ready:
      !enabled ||
      (!refs.isPending &&
        !refs.isError &&
        localDiagnostics.length === 0 &&
        status === "valid" &&
        verifiedSignature.current === requestSignature),
    dirty: currentSignature !== initialSignature,
    rebase: () => setInitialSignature(currentSignature),
    async preflight() {
      if (!(await verify())) throw new Error(t("fixBeforeSave"));
      if (currentSignature === initialSignature) return {};
      return { recipes: [...preservedRecipes, ...(recipe ? [recipe] : [])] };
    },
    /** A diagnostic in the Interface Language: the codes the guided recipe knows, otherwise the engine's own message. */
    diagnosticText(diagnostic: GuidedItemRecipeDiagnostic): string {
      const key = `diag.${diagnostic.code.replace(/^item\.recipe\./, "").replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())}`;
      if (!t.has(key as never)) return diagnostic.message;
      const conflict = (diagnostic as { conflictingItem?: { label?: string } }).conflictingItem;
      return t(key as never, { max: safeMaxStackSize, label: conflict?.label ?? "" } as never);
    },
    markConflict: verify,
    retry: async () => {
      if (refs.isError) await refs.refetch();
      else await verify();
    },
  };
}

type CraftingDraft = ReturnType<typeof useItemCraftingRecipe>;

export function ItemCraftingWorkspace({
  draft,
  disabled,
  output,
}: Readonly<{
  draft: CraftingDraft;
  disabled: boolean;
  output: {
    key: string;
    label: string;
    textureHash?: string | null;
    textureHashes?: string[];
    modelHash?: string | null;
    material: string;
    preview?: ReactNode;
  };
}>) {
  const t = useTranslations("ItemCrafting");
  const [selected, setSelected] = useState<number | null>(null);
  const [dragged, setDragged] = useState<number | null>(null);
  const draggedCell = useRef<number | null>(null);
  const invalid = draft.enabled && (draft.status === "invalid" || draft.status === "error");

  if (!draft.enabled) {
    return (
      <section className="grid min-h-0 flex-1 place-items-center rounded-[28px] bg-surface p-6 sm:p-10">
        <div className="max-w-md text-center">
          <span className="mx-auto mb-5 grid size-16 place-items-center rounded-md bg-primary/10 text-primary">
            <PackagePlus className="size-7" aria-hidden />
          </span>
          <h2 className="text-xl font-semibold">{t("notCraftable")}</h2>
          <p className="mt-2 text-sm text-muted-foreground">{t("notCraftableHint")}</p>
          <Button type="button" className="mt-6" disabled={disabled} onClick={() => draft.setEnabled(true)}>
            <Plus className="size-4" />
            {t("addRecipe")}
          </Button>
        </div>
      </section>
    );
  }

  function moveIngredient(from: number, to: number) {
    if (from === to) return;
    draft.setGrid((current) => {
      const next = [...current];
      [next[from], next[to]] = [next[to] ?? null, next[from] ?? null];
      return next;
    });
    setSelected(to);
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col rounded-[28px] bg-surface p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold">{t("title")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <Button
          type="button"
          variant="ghost"
          disabled={disabled}
          onClick={() => {
            draft.setEnabled(false);
            draft.setGrid(Array.from({ length: GRID_SIZE }, () => null));
            setSelected(null);
          }}
        >
          <Trash2 className="size-4" />
          {t("removeRecipe")}
        </Button>
      </div>

      <div className="grid flex-1 place-items-center py-7 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:gap-8">
        <div className="flex flex-col items-center">
          <p className="mb-3 text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
            {t("ingredients")}
          </p>
          <div
            className={cn(
              "grid grid-cols-3 gap-2 rounded-md p-3 transition-colors",
              invalid ? "bg-destructive/15" : "bg-surface-raised",
            )}
            role="group"
            aria-label={t("gridAria")}
          >
            {draft.grid.map((key, index) => {
              const item = key ? draft.byKey.get(key) : undefined;
              const missing =
                !!key && !key.startsWith("minecraft:") && !item && !draft.refsPending && !draft.refsUnavailable;
              return (
                <ItemPicker
                  key={index}
                  title={t("cellTitle", { cell: index + 1 })}
                  catalogue={draft.catalogue}
                  value={key}
                  onPick={(next) => {
                    draft.setGrid((current) => current.map((value, cell) => (cell === index ? next : value)));
                    setSelected(index);
                  }}
                  emptyLabel={t("clearCell")}
                >
                  <button
                    type="button"
                    disabled={disabled}
                    draggable={!!key && !disabled}
                    aria-label={
                      key
                        ? t("cellFilled", { cell: index + 1, name: item?.label ?? t("notAvailable") })
                        : t("cellEmpty", { cell: index + 1 })
                    }
                    aria-pressed={selected === index}
                    onFocus={() => setSelected(index)}
                    onKeyDown={(event) => {
                      if ((event.key === "Backspace" || event.key === "Delete") && key) {
                        event.preventDefault();
                        draft.setGrid((current) => current.map((value, cell) => (cell === index ? null : value)));
                      }
                    }}
                    onDragStart={(event) => {
                      draggedCell.current = index;
                      setDragged(index);
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData(CRAFTING_CELL_MIME, String(index));
                    }}
                    onDragEnd={() => {
                      draggedCell.current = null;
                      setDragged(null);
                    }}
                    onDragOver={(event) => {
                      if (!event.dataTransfer.types.includes(CRAFTING_CELL_MIME)) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const from = Number(event.dataTransfer.getData(CRAFTING_CELL_MIME));
                      if (from === draggedCell.current && Number.isInteger(from) && from >= 0 && from < GRID_SIZE)
                        moveIngredient(from, index);
                      draggedCell.current = null;
                      setDragged(null);
                    }}
                    className={cn(
                      "grid size-[4.5rem] place-items-center rounded-[18px] bg-surface transition-[background-color,box-shadow,opacity] hover:bg-overlay focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                      selected === index && "ring-2 ring-primary/60",
                      dragged === index && "opacity-40",
                      missing && "bg-destructive/15 text-destructive-text",
                    )}
                  >
                    <CraftingCellFace itemKey={key} item={item} missing={missing} />
                  </button>
                </ItemPicker>
              );
            })}
          </div>
        </div>

        <ArrowRight className="my-5 size-7 text-primary lg:my-0" aria-hidden />

        <div className="flex flex-col items-center">
          <p className="mb-3 text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">{t("result")}</p>
          <div className="relative grid size-28 place-items-center rounded-md bg-surface-raised">
            {output.preview ?? (
              <MinecraftItemIcon
                itemKey={output.key}
                textureHash={output.textureHash}
                textureHashes={output.textureHashes}
                modelHash={output.modelHash}
                fallbackItemKey={output.material}
                className="size-16"
              />
            )}
            <span className="absolute bottom-2 right-2 grid min-w-7 place-items-center rounded-full bg-primary px-2 py-1 text-xs font-semibold text-primary-foreground">
              {draft.resultAmount}
            </span>
          </div>
          <p className="mt-3 max-w-48 truncate text-sm font-medium">{output.label || t("newItem")}</p>
          <div className="mt-4 flex items-center gap-2 rounded-full bg-surface-raised p-1.5">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={t("decrease")}
              disabled={disabled || draft.resultAmount <= 1}
              onClick={() => draft.setResultAmount(draft.resultAmount - 1)}
            >
              <Minus className="size-4" />
            </Button>
            <Input
              type="number"
              min={1}
              max={draft.maxStackSize}
              value={draft.resultAmount}
              disabled={disabled}
              aria-label={t("outputAmount")}
              className="h-8 w-14 rounded-full border-0 bg-surface px-0 text-center tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              onChange={(event) => draft.setResultAmount(Number(event.target.value) || 1)}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={t("increase")}
              disabled={disabled || draft.resultAmount >= draft.maxStackSize}
              onClick={() => draft.setResultAmount(draft.resultAmount + 1)}
            >
              <Plus className="size-4" />
            </Button>
          </div>
        </div>
      </div>

      <div
        className={cn(
          "flex min-h-14 flex-wrap items-center gap-3 rounded-md px-4 py-3 text-sm",
          invalid ? "bg-destructive/10 text-destructive-text" : "bg-surface-raised text-muted-foreground",
        )}
      >
        <RecipeStatus draft={draft} />
        {draft.status === "error" ? (
          <Button type="button" variant="secondary" size="sm" disabled={disabled} onClick={() => void draft.retry()}>
            <RefreshCw className="size-4" /> {t("retry")}
          </Button>
        ) : null}
      </div>
    </section>
  );
}

function RecipeStatus({ draft }: Readonly<{ draft: CraftingDraft }>) {
  const t = useTranslations("ItemCrafting");
  const diagnostic = draft.diagnostics[0];
  if (draft.status === "checking") {
    return (
      <>
        <LoaderCircle className="size-4 animate-spin" /> {t("checking")}
      </>
    );
  }
  if (diagnostic) {
    return (
      <>
        <CircleAlert className="size-4 shrink-0" />{" "}
        <span className="min-w-0 flex-1">{draft.diagnosticText(diagnostic)}</span>
      </>
    );
  }
  return <span className="flex-1">{t("ready")}</span>;
}

function CraftingCellFace({
  itemKey,
  item,
  missing,
}: Readonly<{ itemKey: string | null | undefined; item: Pickable | undefined; missing: boolean }>) {
  const t = useTranslations("ItemCrafting");
  if (!itemKey) return <Plus className="size-5 text-muted-foreground/60" aria-hidden />;
  if (missing) {
    return (
      <span className="grid gap-1 place-items-center px-1 text-center">
        <CircleAlert className="size-5" />
        <span className="text-[9px] leading-tight">{t("notAvailable")}</span>
      </span>
    );
  }
  return (
    <span className="grid place-items-center gap-1">
      <MinecraftItemIcon
        itemKey={itemKey}
        textureHash={item?.textureHash}
        textureHashes={item?.textureHashes}
        modelHash={item?.modelHash}
        className="size-9"
      />
      <span className="max-w-16 truncate text-[9px] text-muted-foreground">{item?.label ?? itemKey}</span>
    </span>
  );
}

function recipeToDraft(recipe: Extract<ContentRecipe, { type: "shaped" }> | undefined): {
  grid: Grid;
  resultAmount: number;
} {
  const grid: Grid = Array.from({ length: GRID_SIZE }, () => null);
  if (!recipe) return { grid, resultAmount: 1 };
  recipe.shape.slice(0, 3).forEach((row, rowIndex) => {
    [...row].slice(0, 3).forEach((symbol, columnIndex) => {
      const ingredient = recipe.ingredients[symbol];
      if (ingredient) grid[rowIndex * 3 + columnIndex] = ingredientKey(ingredient);
    });
  });
  return { grid, resultAmount: recipe.resultAmount ?? 1 };
}

function ingredientKey(ingredient: RecipeIngredient): string {
  if (ingredient.type === "material") return ingredient.material;
  if (ingredient.type === "content") return ingredient.contentId;
  return ingredient.tag;
}

function gridToRecipe(grid: Grid, resultAmount: number, byKey: Map<string, Pickable>): GuidedItemRecipe | null {
  if (!grid.some(Boolean)) return null;
  const symbolByKey = new Map<string, string>();
  const ingredients: Record<string, RecipeIngredient> = {};
  const shape: string[] = [];
  for (let row = 0; row < 3; row++) {
    let pattern = "";
    for (let column = 0; column < 3; column++) {
      const key = grid[row * 3 + column];
      if (!key) {
        pattern += " ";
        continue;
      }
      let symbol = symbolByKey.get(key);
      if (!symbol) {
        symbol = SYMBOLS.charAt(symbolByKey.size);
        symbolByKey.set(key, symbol);
        const custom = byKey.get(key)?.custom || !key.startsWith("minecraft:");
        ingredients[symbol] = custom ? { type: "content", contentId: key } : { type: "material", material: key };
      }
      pattern += symbol;
    }
    shape.push(pattern);
  }
  return normalizeGuidedItemRecipe({
    id: GUIDED_ITEM_RECIPE_ID,
    type: "shaped",
    shape,
    ingredients,
    resultAmount,
  });
}
