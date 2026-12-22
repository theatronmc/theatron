"use client";

import { useTranslations } from "next-intl";
import { ApiError } from "@/lib/api-client";
import {
  guidedItemRecipeMaxStackSize,
  inspectItemBaseAttack,
  recognizeItemMechanicPresets,
  isItemNameStyle,
  type ContentRecipe,
  type ItemDraftBody,
} from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { useCustomItem } from "@/features/studio-items/api/custom-items";
import { ItemEditorScreen } from "./editor/item-editor-screen";
import type { ItemEditorInitial } from "./editor/item-editor-initial";
import { baseTextureAssignments } from "./item-base-textures";

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function ItemDetailScreen({ serverId, itemId }: Readonly<{ serverId: string; itemId: string }>) {
  const t = useTranslations("ItemDetail");
  const item = useCustomItem(itemId);
  const body = record(item.data?.body);
  const presentation = record(body.presentation);
  const carrier = record(body.carrier);
  const textureHash = text(presentation.textureAssetId);
  const textureAssignments = baseTextureAssignments(body.assets);
  const singleHash = textureHash ? [textureHash] : [];
  const textureHashes = Array.isArray(body.assets)
    ? textureAssignments.map(({ textureHash }) => textureHash)
    : singleHash;
  const missing = item.data && item.data.kind !== "item";

  if (item.isPending) {
    return (
      <section className="flex min-h-0 flex-1 items-center justify-center p-6">
        <p role="status">{t("loading")}</p>
      </section>
    );
  }

  if (item.isError || missing || !textureHash) {
    return (
      <section className="flex min-h-0 flex-1 items-center justify-center p-6">
        <div role="alert" className="space-y-4 rounded-[28px] bg-surface p-8">
          <p>
            {missing || (item.error instanceof ApiError && item.error.status === 404) ? t("notFound") : t("loadError")}
          </p>
          {!missing && (
            <Button variant="secondary" onClick={() => void item.refetch()}>
              {t("tryAgain")}
            </Button>
          )}
        </div>
      </section>
    );
  }

  const initial: ItemEditorInitial = {
    baseAttack: inspectItemBaseAttack(body.dataComponents),
    mechanicPresets: recognizeItemMechanicPresets(
      Array.isArray(body.interactions) ? body.interactions : [],
      item.data.key,
    ).map((group) => group.preset),
    recipes: Array.isArray(body.recipes) ? (body.recipes as ContentRecipe[]) : [],
    maxStackSize: guidedItemRecipeMaxStackSize(record(body.dataComponents)),
    id: item.data.id,
    key: item.data.key,
    name: item.data.label,
    nameStyle: isItemNameStyle(presentation.nameStyle) ? presentation.nameStyle : undefined,
    description: text(presentation.description) ?? "",
    material: text(carrier.material) ?? "minecraft:paper",
    textureHash,
    textureHashes,
    textureAssignments,
    modelHash: text(presentation.modelAssetId),
    lockVersion: item.data.lockVersion,
    archived: item.data.archivedAt !== null,
    officialCopy: item.data.officialCopy,
    droppedRecipes: Array.isArray(item.data.authoringMetadata.droppedRecipes)
      ? (item.data.authoringMetadata.droppedRecipes as Array<{ recipeId: string; missingIngredient: string }>)
      : [],
    savedBody: body as unknown as ItemDraftBody,
  };

  return <ItemEditorScreen serverId={serverId} initial={initial} />;
}
