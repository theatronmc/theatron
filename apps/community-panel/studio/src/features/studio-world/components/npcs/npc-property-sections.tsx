"use client";

import { useMemo, useState } from "react";
import {
  NPC_CAPABILITY_CATALOG,
  type ContentPropertyValue,
  type NamespacedKey,
  type NpcCapabilityDescriptor,
} from "@apeyron-engineering/shared-types";
import { useTranslations } from "next-intl";
import { ChevronDown, CircleAlert, Eye, Minus, Plus, Sparkles, Trash2, Zap } from "lucide-react";
import {
  AuthoringPickerDialog,
  type AuthoringPickerItem,
  useNpcCapabilities,
} from "@/features/authoring-kernel/public";
import { MinecraftColorSelect } from "@/features/studio-world/components/world-map/minecraft-color-select";
import { minecraftColorValue } from "@/lib/minecraft-colors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  buildNpcPropertyPanelModel,
  npcNumericPropertyStep,
  npcNumericPropertyValue,
  npcPropertyRowKind,
  npcSwitchPropertyChecked,
  npcSwitchPropertyValue,
  type NpcPropertyPanelSurface,
} from "./npc-property-model";

function surfaceIconFor(surface: NpcPropertyPanelSurface) {
  if (surface === "appearance") return Eye;
  return surface === "behavior" ? Zap : Sparkles;
}

function useCapabilityText() {
  const t = useTranslations("NpcProperties");
  return useMemo(() => {
    const slug = (descriptor: Pick<NpcCapabilityDescriptor, "key">) =>
      descriptor.key.replace("theatron:npc.", "").replaceAll(".", "-");
    const section = (name: string) => (t.has(`sections.${name}` as never) ? t(`sections.${name}` as never) : name);
    return {
      label: (descriptor: NpcCapabilityDescriptor) =>
        t.has(`capabilities.${slug(descriptor)}.label` as never)
          ? t(`capabilities.${slug(descriptor)}.label` as never)
          : descriptor.label,
      hint: (descriptor: NpcCapabilityDescriptor) =>
        t.has(`capabilities.${slug(descriptor)}.hint` as never)
          ? t(`capabilities.${slug(descriptor)}.hint` as never)
          : t("sectionOption", { section: section(descriptor.section) }),
      section,
    };
  }, [t]);
}

type ObjectValue = Record<string, unknown>;
type ListValue = unknown[];

export function npcPropertyDraft(value: ContentPropertyValue | undefined, descriptor: NpcCapabilityDescriptor): string {
  if (!value) return npcDefaultPropertyDraft(descriptor);
  if (value.type === "flag") return "true";
  if (value.type === "color") return `#${value.value.toString(16).padStart(6, "0")}`;
  if (value.type === "list" || value.type === "object") return JSON.stringify(value.value);
  if (value.type === "rich-text" && Array.isArray(value.value)) return value.value.join("\n");
  return String(value.value);
}

export function npcTypedPropertyValue(descriptor: NpcCapabilityDescriptor, draft: string): ContentPropertyValue | null {
  try {
    switch (descriptor.valueKind) {
      case "flag":
        return draft === "true" ? { type: "flag" } : null;
      case "boolean":
        return { type: "boolean", value: draft === "true" };
      case "integer":
        return draft.trim() && Number.isFinite(Number(draft))
          ? { type: "integer", value: Math.trunc(Number(draft)) }
          : null;
      case "decimal":
        return draft.trim() && Number.isFinite(Number(draft))
          ? npcNumericPropertyValue(descriptor, Number(draft))
          : null;
      case "color":
        return /^#[0-9a-f]{6}$/i.test(draft) ? { type: "color", value: Number.parseInt(draft.slice(1), 16) } : null;
      case "namespaced-key":
        return /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(draft)
          ? { type: "namespaced-key", value: draft as NamespacedKey }
          : null;
      case "list": {
        const value: unknown = JSON.parse(draft);
        return Array.isArray(value) ? { type: "list", value } : null;
      }
      case "object": {
        const value: unknown = JSON.parse(draft);
        return value && typeof value === "object" && !Array.isArray(value)
          ? { type: "object", value: value as Record<string, unknown> }
          : null;
      }
      case "rich-text":
        return { type: "rich-text", value: draft.includes("\n") ? draft.split("\n") : draft };
      default:
        return { type: "text", value: draft };
    }
  } catch {
    return null;
  }
}

function npcDefaultPropertyDraft(descriptor: NpcCapabilityDescriptor): string {
  switch (descriptor.key) {
    case "theatron:npc.appearance.glow":
      return JSON.stringify({ enabled: true, color: "white" });
    case "theatron:npc.appearance.effects":
      return JSON.stringify([{ effect: "minecraft:speed", amplifier: 0, durationTicks: 200, particles: true }]);
    case "theatron:npc.appearance.sounds":
      return JSON.stringify({ ambient: "", hurt: "", death: "", volume: 1 });
    case "theatron:npc.appearance.scale":
      return JSON.stringify({ scale: 1, width: 0, height: 0, offsetY: 0 });
    case "theatron:npc.physics.vulnerability":
      return JSON.stringify({ invulnerable: false, fire: true, fall: true, projectiles: true });
    case "theatron:npc.physics.health":
      return "20";
    default:
      if (descriptor.valueKind === "flag" || descriptor.valueKind === "boolean") return "true";
      if (descriptor.valueKind === "integer" || descriptor.valueKind === "decimal") return "1";
      if (descriptor.valueKind === "color") return `#${"ffffff"}`;
      if (descriptor.valueKind === "namespaced-key") return "minecraft:default";
      if (descriptor.valueKind === "list") return JSON.stringify([]);
      if (descriptor.valueKind === "object") return JSON.stringify({});
      return "";
  }
}

export function NpcPropertySections({
  serverId,
  entityType,
  surface,
  values,
  onChange,
  excludedKeys = [],
}: Readonly<{
  serverId: string;
  entityType: NamespacedKey;
  surface: NpcPropertyPanelSurface;
  values: Record<NamespacedKey, ContentPropertyValue>;
  onChange: (next: Record<NamespacedKey, ContentPropertyValue>) => void;
  excludedKeys?: NamespacedKey[];
}>) {
  const t = useTranslations("NpcProperties");
  const text = useCapabilityText();
  const catalog = useNpcCapabilities(serverId);
  const properties = catalog.data?.catalog.properties ?? NPC_CAPABILITY_CATALOG;
  const panelModel = useMemo(
    () => buildNpcPropertyPanelModel({ entityType, excludedKeys, properties, surface, values }),
    [entityType, excludedKeys, properties, surface, values],
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerItems = useMemo(
    () =>
      panelModel.pickerDescriptors.map((descriptor): AuthoringPickerItem<NpcCapabilityDescriptor> => ({
        id: descriptor.key,
        label: text.label(descriptor),
        hint: text.hint(descriptor),
        group: text.section(descriptor.section),
        value: descriptor,
        icon: surfaceIconFor(surface),
        badge: descriptor.key in values ? t("active") : undefined,
        selected: descriptor.key in values,
      })),
    [panelModel.pickerDescriptors, surface, t, text, values],
  );
  const groupOrder = useMemo(() => [...new Set(pickerItems.map((item) => item.group))], [pickerItems]);
  const glowDescriptor = panelModel.directDescriptors.find(
    (descriptor) => descriptor.key === "theatron:npc.appearance.glow",
  );
  const hasPickerOptions = panelModel.pickerDescriptors.length > 0;

  if (!glowDescriptor && !hasPickerOptions) return null;
  return (
    <section className="border-border mt-5 space-y-4 border-t pt-4">
      {glowDescriptor ? (
        <NpcGlowControl
          value={values[glowDescriptor.key]}
          onUpdate={(next) => onChange({ ...values, [glowDescriptor.key]: next })}
        />
      ) : null}

      {hasPickerOptions ? (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="w-full justify-center"
          onClick={() => setPickerOpen(true)}
        >
          <Plus className="size-4" />
          {t(`surfaces.${surface}.action`)}
        </Button>
      ) : null}

      {catalog.isError ? (
        <p className="bg-status-warning/10 flex gap-2 rounded-xs p-2 text-[11px]">
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
          {t("serverOffline")}
        </p>
      ) : null}

      {panelModel.configuredDescriptors.length > 0 ? (
        <div className="divide-border divide-y">
          {panelModel.configuredDescriptors.map((descriptor) => (
            <CapabilityRow
              key={descriptor.key}
              descriptor={descriptor}
              label={text.label(descriptor)}
              value={values[descriptor.key]}
              onUpdate={(next) => onChange({ ...values, [descriptor.key]: next })}
              onRemove={() => {
                const next = { ...values };
                delete next[descriptor.key];
                onChange(next);
              }}
            />
          ))}
        </div>
      ) : null}

      <AuthoringPickerDialog
        open={pickerOpen && hasPickerOptions}
        title={t(`surfaces.${surface}.action`)}
        searchPlaceholder={t("searchPlaceholder")}
        emptyLabel={t("noOptions")}
        groupOrder={groupOrder}
        items={pickerItems}
        onPick={(descriptor) => {
          if (!(descriptor.key in values)) {
            const value = npcTypedPropertyValue(descriptor, npcDefaultPropertyDraft(descriptor));
            if (value) onChange({ ...values, [descriptor.key]: value });
          }
          setPickerOpen(false);
        }}
        onClose={() => setPickerOpen(false)}
      />
    </section>
  );
}

function CapabilityRow({
  descriptor,
  label,
  value,
  onUpdate,
  onRemove,
}: Readonly<{
  descriptor: NpcCapabilityDescriptor;
  label: string;
  value: ContentPropertyValue | undefined;
  onUpdate: (next: ContentPropertyValue) => void;
  onRemove: () => void;
}>) {
  const t = useTranslations("NpcProperties");
  if (npcPropertyRowKind(descriptor) === "switch") {
    const checked = npcSwitchPropertyChecked(value);
    return (
      <div className="flex min-h-10 items-center gap-3 py-1.5">
        <p className="min-w-0 flex-1 truncate text-xs">{label}</p>
        <Switch
          aria-label={label}
          checked={checked}
          onCheckedChange={(next) => onUpdate(npcSwitchPropertyValue(descriptor, next))}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t("removeNamed", { name: label })}
          onClick={onRemove}
        >
          <Trash2 className="size-4" />
        </Button>
      </div>
    );
  }

  return (
    <details className="group py-1.5">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-3">
        <p className="min-w-0 flex-1 truncate text-xs">{label}</p>
        <ChevronDown
          className="text-muted-foreground size-4 -rotate-90 transition-transform group-open:rotate-0"
          aria-hidden
        />
      </summary>
      <div className="space-y-3 pb-2 pt-1">
        <PropertyInlineControl descriptor={descriptor} value={value} onUpdate={onUpdate} />
        <div className="flex justify-end">
          <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={onRemove}>
            <Trash2 className="mr-1.5 size-3.5" />
            {t("remove")}
          </Button>
        </div>
      </div>
    </details>
  );
}

function PropertyInlineControl({
  descriptor,
  value,
  onUpdate,
}: Readonly<{
  descriptor: NpcCapabilityDescriptor;
  value: ContentPropertyValue | undefined;
  onUpdate: (next: ContentPropertyValue) => void;
}>) {
  const t = useTranslations("NpcProperties");
  const text = useCapabilityText();
  const label = text.label(descriptor);
  const draft = npcPropertyDraft(value, descriptor);
  const setDraft = (nextDraft: string) => {
    const typed = npcTypedPropertyValue(descriptor, nextDraft);
    if (typed) onUpdate(typed);
  };

  if (descriptor.valueKind === "integer" || descriptor.valueKind === "decimal") {
    const step = npcNumericPropertyStep(descriptor);
    const numeric = Number(draft) || 0;
    const update = (next: number) => {
      const typed = npcNumericPropertyValue(descriptor, next);
      onUpdate(typed);
    };
    return (
      <div className="space-y-1.5">
        <label
          className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase"
          htmlFor={`npc-property-${descriptor.key}`}
        >
          {t("value")}
        </label>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="icon"
            variant="outline"
            aria-label={t("decrease", { name: label })}
            onClick={() => update(numeric - step)}
          >
            <Minus className="size-3.5" />
          </Button>
          <Input
            id={`npc-property-${descriptor.key}`}
            type="number"
            step={step}
            value={draft}
            onChange={(event) => update(Number(event.target.value) || 0)}
            className="text-center"
          />
          <Button
            type="button"
            size="icon"
            variant="outline"
            aria-label={t("increase", { name: label })}
            onClick={() => update(numeric + step)}
          >
            <Plus className="size-3.5" />
          </Button>
        </div>
      </div>
    );
  }

  if (descriptor.key === "theatron:npc.appearance.glow") {
    return <NpcGlowControl value={value} onUpdate={onUpdate} />;
  }

  if (descriptor.key === "theatron:npc.appearance.sounds") {
    return <SoundsControl value={value} onUpdate={onUpdate} />;
  }

  if (descriptor.key === "theatron:npc.appearance.effects") {
    return <EffectsControl value={value} onUpdate={onUpdate} />;
  }

  if (descriptor.key === "theatron:npc.physics.vulnerability") {
    return <VulnerabilityControl value={value} onUpdate={onUpdate} />;
  }

  if (descriptor.valueKind === "color") {
    return (
      <div className="flex items-end gap-3">
        <label className="space-y-1.5">
          <span className="text-muted-foreground block text-[10px] tracking-[0.14em] uppercase">{t("color")}</span>
          <Input
            type="color"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            className="h-10 w-16 p-1"
          />
        </label>
        <label className="min-w-0 flex-1 space-y-1.5">
          <span className="text-muted-foreground block text-[10px] tracking-[0.14em] uppercase">{t("code")}</span>
          <Input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={t("colorCode")} />
        </label>
      </div>
    );
  }

  if (descriptor.valueKind === "text" || descriptor.valueKind === "namespaced-key") {
    return (
      <label className="block space-y-1.5">
        <span className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase">
          {descriptor.valueKind === "namespaced-key" ? t("value") : t("text")}
        </span>
        <Input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={descriptor.valueKind === "namespaced-key" ? "minecraft:value" : t("writeHere")}
        />
      </label>
    );
  }

  if (descriptor.valueKind === "rich-text") {
    return (
      <label className="block space-y-1.5">
        <span className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase">{t("text")}</span>
        <Textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          rows={3}
          placeholder={t("oneLine")}
        />
      </label>
    );
  }

  return null;
}

export function NpcGlowControl({
  value,
  onUpdate,
}: Readonly<{
  value: ContentPropertyValue | undefined;
  onUpdate: (next: ContentPropertyValue) => void;
}>) {
  const t = useTranslations("NpcProperties");
  const object = asObject(value, { enabled: false, color: "white" });
  const update = (patch: ObjectValue) => onUpdate({ type: "object", value: { ...object, ...patch } });
  const color = minecraftColorValue(object.color) ?? "white";
  const enabled = value?.type === "object" && object.enabled !== false;
  return (
    <div className="space-y-3">
      <SettingSwitch
        label={t("glowingOutline")}
        checked={enabled}
        onCheckedChange={(next) => update({ enabled: next })}
      />
      {enabled ? (
        <div className="space-y-1.5">
          <p className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase">{t("outlineColor")}</p>
          <MinecraftColorSelect
            value={color}
            onValueChange={(next) => update({ color: next ?? "white" })}
            className="h-9 text-xs"
          />
        </div>
      ) : null}
    </div>
  );
}

function SoundsControl({
  value,
  onUpdate,
}: Readonly<{
  value: ContentPropertyValue | undefined;
  onUpdate: (next: ContentPropertyValue) => void;
}>) {
  const t = useTranslations("NpcProperties");
  const object = asObject(value, { ambient: "", hurt: "", death: "", volume: 1 });
  const update = (key: string, next: string | number) =>
    onUpdate({ type: "object", value: { ...object, [key]: next } });
  return (
    <div className="space-y-3">
      <TextField
        label={t("ambientSound")}
        value={String(object.ambient ?? "")}
        placeholder="minecraft:entity.villager.ambient"
        onChange={(next) => update("ambient", next)}
      />
      <TextField
        label={t("hurtSound")}
        value={String(object.hurt ?? "")}
        placeholder="minecraft:entity.villager.hurt"
        onChange={(next) => update("hurt", next)}
      />
      <TextField
        label={t("deathSound")}
        value={String(object.death ?? "")}
        placeholder="minecraft:entity.villager.death"
        onChange={(next) => update("death", next)}
      />
      <NumberField
        label={t("volume")}
        value={numberFieldValue(object.volume, 1)}
        min={0}
        step={0.1}
        onChange={(next) => update("volume", next)}
      />
    </div>
  );
}

function EffectsControl({
  value,
  onUpdate,
}: Readonly<{
  value: ContentPropertyValue | undefined;
  onUpdate: (next: ContentPropertyValue) => void;
}>) {
  const t = useTranslations("NpcProperties");
  const list = asList(value, [{ effect: "minecraft:speed", amplifier: 0, durationTicks: 200, particles: true }]);
  const updateEntry = (index: number, patch: ObjectValue) => {
    const row = asRecord(list[index]);
    const next = [...list];
    next[index] = { ...row, ...patch };
    onUpdate({ type: "list", value: next });
  };
  const removeEntry = (index: number) =>
    onUpdate({ type: "list", value: list.filter((_, entryIndex) => entryIndex !== index) });
  const addEntry = () =>
    onUpdate({
      type: "list",
      value: [...list, { effect: "minecraft:speed", amplifier: 0, durationTicks: 200, particles: true }],
    });
  return (
    <div className="space-y-2">
      {list.map((entry, index) => {
        const row = asRecord(entry);
        return (
          <details key={index} className="group border-border border-t pt-2" open={index === 0}>
            <summary className="flex min-h-8 cursor-pointer list-none items-center gap-2">
              <span className="min-w-0 flex-1 text-xs">{t("effectN", { number: index + 1 })}</span>
              <ChevronDown
                className="text-muted-foreground size-4 -rotate-90 transition-transform group-open:rotate-0"
                aria-hidden
              />
            </summary>
            <div className="space-y-3 pb-2 pt-2">
              <TextField
                label={t("effect")}
                value={String(row.effect ?? "")}
                placeholder="minecraft:speed"
                onChange={(next) => updateEntry(index, { effect: next })}
              />
              <div className="grid grid-cols-2 gap-2">
                <NumberField
                  label={t("level")}
                  value={numberFieldValue(row.amplifier, 0)}
                  min={0}
                  step={1}
                  onChange={(next) => updateEntry(index, { amplifier: Math.trunc(next) })}
                />
                <NumberField
                  label={t("duration")}
                  value={numberFieldValue(row.durationTicks, 200)}
                  min={1}
                  step={1}
                  onChange={(next) => updateEntry(index, { durationTicks: Math.trunc(next) })}
                />
              </div>
              <SettingSwitch
                label={t("particles")}
                checked={row.particles !== false}
                onCheckedChange={(particles) => updateEntry(index, { particles })}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={() => removeEntry(index)}
              >
                <Trash2 className="mr-1.5 size-3.5" />
                {t("removeEffect")}
              </Button>
            </div>
          </details>
        );
      })}
      <Button type="button" variant="outline" size="sm" className="h-8 w-full text-xs" onClick={addEntry}>
        <Plus className="mr-1.5 size-3.5" />
        {t("addEffect")}
      </Button>
    </div>
  );
}

function VulnerabilityControl({
  value,
  onUpdate,
}: Readonly<{
  value: ContentPropertyValue | undefined;
  onUpdate: (next: ContentPropertyValue) => void;
}>) {
  const t = useTranslations("NpcProperties");
  const object = asObject(value, { invulnerable: false, fire: true, fall: true, projectiles: true });
  const update = (patch: ObjectValue) => onUpdate({ type: "object", value: { ...object, ...patch } });
  return (
    <div className="space-y-2">
      <SettingSwitch
        label={t("invulnerable")}
        checked={object.invulnerable === true}
        onCheckedChange={(invulnerable) => update({ invulnerable })}
      />
      <SettingSwitch
        label={t("fireDamage")}
        checked={object.fire !== false}
        onCheckedChange={(fire) => update({ fire })}
      />
      <SettingSwitch
        label={t("fallDamage")}
        checked={object.fall !== false}
        onCheckedChange={(fall) => update({ fall })}
      />
      <SettingSwitch
        label={t("projectileDamage")}
        checked={object.projectiles !== false}
        onCheckedChange={(projectiles) => update({ projectiles })}
      />
    </div>
  );
}

function SettingSwitch({
  label,
  checked,
  onCheckedChange,
}: Readonly<{
  label: string;
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
}>) {
  return (
    <div className="flex min-h-9 items-center gap-3">
      <span className="min-w-0 flex-1 text-xs">{label}</span>
      <Switch aria-label={label} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}

function NumberField({
  label,
  value,
  min,
  step,
  onChange,
}: Readonly<{
  label: string;
  value: number;
  min?: number;
  step: number;
  onChange: (next: number) => void;
}>) {
  const t = useTranslations("NpcProperties");
  const update = (next: number) => onChange(Math.max(min ?? Number.NEGATIVE_INFINITY, next));
  return (
    <div className="space-y-1.5">
      <label className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase">{label}</label>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="icon"
          variant="outline"
          aria-label={t("decrease", { name: label })}
          onClick={() => update(value - step)}
        >
          <Minus className="size-3.5" />
        </Button>
        <Input
          type="number"
          step={step}
          min={min}
          value={value}
          onChange={(event) => update(Number(event.target.value) || 0)}
          className="text-center"
        />
        <Button
          type="button"
          size="icon"
          variant="outline"
          aria-label={t("increase", { name: label })}
          onClick={() => update(value + step)}
        >
          <Plus className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}

function TextField({
  label,
  value,
  placeholder,
  onChange,
}: Readonly<{
  label: string;
  value: string;
  placeholder: string;
  onChange: (next: string) => void;
}>) {
  return (
    <label className="block space-y-1.5">
      <span className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase">{label}</span>
      <Input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} />
    </label>
  );
}

function asObject(value: ContentPropertyValue | undefined, fallback: ObjectValue): ObjectValue {
  if (value?.type === "object") return { ...fallback, ...value.value };
  return fallback;
}

function asList(value: ContentPropertyValue | undefined, fallback: ListValue): ListValue {
  if (value?.type === "list") return value.value;
  return fallback;
}

function asRecord(value: unknown): ObjectValue {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as ObjectValue) : {};
}

function numberFieldValue(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
