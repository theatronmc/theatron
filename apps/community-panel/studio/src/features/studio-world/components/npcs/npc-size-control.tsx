"use client";

import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { NPC_SCALE_MAX, NPC_SCALE_MIN, type ContentPropertyValue } from "@apeyron-engineering/shared-types";
import { cn } from "@/components/ui/utils";
import { RangeSlider } from "@/components/ui/range-slider";
import { NpcCatalogCard } from "./npc-catalog-card";
import {
  NPC_SIZE_PRESETS,
  npcScaleFromSliderPosition,
  npcScalePropertyFor,
  npcScaleSliderPosition,
  npcSizeSelection,
  resolveNpcScaleFromProperty,
} from "@/components/minecraft/npc-scale-model";

export const NPC_SIZE_ACCORDION_TRIGGER_CLASS =
  "hover:bg-muted/25 focus-visible:ring-primary/40 flex min-h-10 w-full items-center gap-3 rounded-xs px-2 text-left transition-colors focus-visible:ring-1 focus-visible:outline-none";

export function NpcScaleSlider({ scale, onChange }: Readonly<{ scale: number; onChange: (scale: number) => void }>) {
  const t = useTranslations("NpcSize");
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <label className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase" htmlFor="npc-size-scale">
          {t("scale", { min: String(NPC_SCALE_MIN), max: String(NPC_SCALE_MAX) })}
        </label>
        <output className="text-xs font-medium tabular-nums" htmlFor="npc-size-scale">
          {scale}×
        </output>
      </div>
      <RangeSlider
        id="npc-size-scale"
        min={Math.log2(NPC_SCALE_MIN)}
        max={Math.log2(NPC_SCALE_MAX)}
        step={0.01}
        value={npcScaleSliderPosition(scale)}
        aria-valuemin={NPC_SCALE_MIN}
        aria-valuemax={NPC_SCALE_MAX}
        aria-valuenow={scale}
        aria-valuetext={`${scale}×`}
        onChange={(event) => onChange(npcScaleFromSliderPosition(Number(event.target.value)))}
      />
      <div className="text-muted-foreground flex justify-between text-[10px] tabular-nums" aria-hidden>
        <span>{NPC_SCALE_MIN}×</span>
        <span>{NPC_SCALE_MAX}×</span>
      </div>
    </div>
  );
}

export function NpcSizePresetGrid({ scale, onChange }: Readonly<{ scale: number; onChange: (scale: number) => void }>) {
  const t = useTranslations("NpcSize");
  const selection = npcSizeSelection(scale);
  return (
    <div className="stagger-children grid grid-cols-2 gap-2">
      {NPC_SIZE_PRESETS.map((preset, index) => (
        <NpcCatalogCard
          key={preset.id}
          index={index}
          testId="npc-size-preset"
          image={preset.image}
          imageFit="cover"
          eyebrow={`${preset.scale}×`}
          label={t(`presets.${preset.id}`)}
          selected={selection.id === preset.id}
          onClick={() => onChange(preset.scale)}
        />
      ))}
    </div>
  );
}

export function NpcSizeControl({
  value,
  onChange,
}: Readonly<{
  value: ContentPropertyValue | undefined;
  onChange: (next: ContentPropertyValue | undefined) => void;
}>) {
  const t = useTranslations("NpcSize");
  const externalScale = resolveNpcScaleFromProperty(value);
  const [scale, setScale] = useState(externalScale);
  const [open, setOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const selection = npcSizeSelection(scale);
  const selectionLabel = t(`presets.${selection.id}`);

  useEffect(() => {
    setScale(externalScale);
  }, [externalScale]);

  const applyScale = (nextScale: number) => {
    setScale(nextScale);
    onChange(npcScalePropertyFor(nextScale));
  };

  return (
    <section className="border-border mt-5 border-t pt-4" aria-label={t("size")}>
      <button
        type="button"
        className={NPC_SIZE_ACCORDION_TRIGGER_CLASS}
        aria-controls="npc-size-options"
        aria-label={t("sizeNamed", { name: selectionLabel })}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="min-w-0 flex-1 text-sm font-medium">{t("size")}</span>
        <span className="text-muted-foreground text-xs">{selectionLabel}</span>
        <ChevronDown className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")} aria-hidden />
      </button>

      {open ? (
        <div id="npc-size-options" className="space-y-2 pt-3">
          <NpcSizePresetGrid scale={scale} onChange={applyScale} />

          <button
            type="button"
            className={cn(NPC_SIZE_ACCORDION_TRIGGER_CLASS, "text-muted-foreground text-xs hover:text-foreground")}
            aria-controls="npc-size-advanced"
            aria-expanded={advancedOpen}
            onClick={() => setAdvancedOpen((current) => !current)}
          >
            {t("advanced")}
            <ChevronDown
              className={cn("ml-auto size-4 transition-transform", advancedOpen && "rotate-180")}
              aria-hidden
            />
          </button>
          {advancedOpen ? (
            <div id="npc-size-advanced" className="pt-2">
              <NpcScaleSlider scale={scale} onChange={applyScale} />
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
