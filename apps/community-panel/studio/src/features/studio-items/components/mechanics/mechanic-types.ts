import type { useTranslations } from "next-intl";
import { type ItemMechanicPreset, type ItemMechanicPresetType } from "@apeyron-engineering/shared-types";
import type { useItemMechanicPresets } from "./use-item-mechanic-presets";

export type DisplayType = ItemMechanicPresetType | "base-attack";
export type DisplayPreset = ItemMechanicPreset | { type: "base-attack" };
export type MechanicsT = ReturnType<typeof useTranslations<"ItemMechanics">>;
export type NumberFormat = (value: number) => string;
export type Draft = ReturnType<typeof useItemMechanicPresets>;
