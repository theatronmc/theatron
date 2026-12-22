import { Archive, Images } from "lucide-react";
import { ITEM_MATERIAL_KEYS } from "@apeyron-engineering/shared-types";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { minecraftItemName } from "@/config/minecraft/minecraft-items";
import { ItemNameInput } from "@/components/item-display/item-name-input";
import { MinecraftRegistryPicker } from "@/components/item-editor/minecraft-registry-picker";
import type { ItemEditorState } from "@/features/studio-items/components/editor/use-item-editor-state";

const MATERIALS = [...ITEM_MATERIAL_KEYS];

export type AppearanceFieldsState = Pick<
  ItemEditorState,
  | "t"
  | "name"
  | "nameStyle"
  | "setName"
  | "setNameStyle"
  | "material"
  | "setMaterial"
  | "controls"
  | "maxStackSize"
  | "setMaxStackSize"
  | "description"
  | "setDescription"
>;

export function AppearanceFields({ state }: Readonly<{ state: AppearanceFieldsState }>) {
  const {
    t,
    name,
    nameStyle,
    setName,
    setNameStyle,
    material,
    setMaterial,
    controls,
    maxStackSize,
    setMaxStackSize,
    description,
    setDescription,
  } = state;
  return (
    <>
      <div className="space-y-2">
        <Label htmlFor="item-name">{t("name")}</Label>
        <ItemNameInput value={name} style={nameStyle} onChange={setName} onStyleChange={setNameStyle} />
      </div>
      <div className="space-y-2">
        <Label>{t("baseMinecraft")}</Label>
        <MinecraftRegistryPicker
          value={material}
          onChange={setMaterial}
          minecraftOptions={MATERIALS}
          getOptionLabel={(value) => minecraftItemName(value.replace(/^minecraft:/, ""))}
          disabled={controls.material}
          ariaLabel={t("baseMinecraft")}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="item-max-stack-size">{t("maxStack")}</Label>
        <Input
          id="item-max-stack-size"
          type="number"
          inputMode="numeric"
          min={1}
          max={64}
          step={1}
          value={maxStackSize}
          disabled={controls.maxStackSize}
          onChange={(event) => setMaxStackSize(Math.max(1, Math.min(64, Number(event.target.value) || 1)))}
          aria-describedby="item-max-stack-size-help"
          className="border-0 bg-surface-raised"
        />
        <p id="item-max-stack-size-help" className="text-xs text-muted-foreground">
          1–64
        </p>
      </div>
      <div className="space-y-2 sm:col-span-2 lg:col-span-3">
        <Label htmlFor="item-description">{t("description")}</Label>
        <Textarea
          id="item-description"
          maxLength={1000}
          value={description}
          disabled={controls.description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder={t("describePlaceholder")}
          className="h-16 min-h-16 resize-none rounded-md border-0 bg-surface-raised"
        />
      </div>
    </>
  );
}

export type UploadModeTabsState = Pick<ItemEditorState, "t" | "busy" | "creationMode" | "setCreationMode">;

export function UploadModeTabs({ state }: Readonly<{ state: UploadModeTabsState }>) {
  const { t, busy, creationMode, setCreationMode } = state;
  return (
    <div className="flex items-center justify-between gap-4 sm:col-span-2 lg:col-span-3">
      <div className="hidden sm:block">
        <p className="text-sm font-medium">{t("appearanceFiles")}</p>
        <p className="text-xs text-muted-foreground">{t("chooseUpload")}</p>
      </div>
      <Tabs
        value={creationMode}
        onValueChange={(value) => setCreationMode(value as "zip" | "files")}
        className="w-full sm:max-w-md"
      >
        <TabsList aria-label={t("uploadAria")} className="w-full">
          <TabsTrigger value="zip" disabled={busy}>
            <Archive className="size-4" />
            {t("zip")}
          </TabsTrigger>
          <TabsTrigger value="files" disabled={busy}>
            <Images className="size-4" />
            {t("jsonPng")}
          </TabsTrigger>
        </TabsList>
      </Tabs>
    </div>
  );
}
