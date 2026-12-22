"use client";

import Image from "next/image";
import { Presence } from "@apeyron-engineering/shared-components/motion";
import { CrossFade } from "@/components/motion/cross-fade";
import { minecraftBackdrop as minecraftBackground } from "@/components/ui/assets";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useLocale, useTranslations } from "next-intl";
import Link from "@/components/navigation/guarded-link";
import { Backpack, Check, ChevronDown, Eye, Gauge, MessageCircle, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Field,
  Segmented,
  ToggleRow,
  NpcGoalPanel,
  useNpcCapabilities,
  CHARACTERS,
  DEFAULT_GOAL,
  MOVEMENTS,
  SPEEDS,
  readEquipment,
  readGoal,
  readInventory,
  readPatrolRoute,
  type CrowdDefaults,
  type Equipment,
  type Override,
  type OverridePatch,
  DEFAULT_NPC_POINT,
  type WorldMap,
  type NpcPointMovementValue,
} from "@/features/authoring-kernel/public";
import { SkinStage } from "@/components/minecraft/skin-stage";
import { DEFAULT_DISPLAY, type SkinDisplay } from "@/components/minecraft/skin-display";
import { NpcInventoryGrid } from "./npc-inventory-grid";
import { EquipmentHud } from "./equipment-hud";
import { FloatingPanel } from "./floating-panel";
import { NpcAppearancePanel } from "./npc-appearance-panel";
import { NpcGlowControl, NpcPropertySections } from "./npc-property-sections";
import { NpcPreviewUnavailable } from "./npc-preview-unavailable";
import { resolveNpcPreview } from "./npc-preview-provider";
import { buildNpcEntityTypeOptions, npcEntityTypeLabel, type NpcEntityTypeOption } from "./npc-entity-types";
import { useNpcSheetTerms } from "./npc-sheet-terms";
import { usePresetSkin } from "@/api/preset-skins";
import {
  NPC_ENTITY_TYPE_CATALOG,
  npcEntityAuthoringProfile,
  readNpcSkinSource,
  type NamespacedKey,
} from "@apeyron-engineering/shared-types";
import { cn } from "@/components/ui/utils";
import { PatrolRouteMapEditor } from "./patrol-route-map-editor";
import { SkinPreviewMode, type SkinPreviewCandidate } from "./skin-preview-mode";
import { NpcSizeControl } from "./npc-size-control";
import { npcScaleControlAvailable, resolveNpcScaleFromProperty } from "@/components/minecraft/npc-scale-model";
import { NpcPointMovementControls } from "./npc-point-movement-controls";

type MovementChoice = "inherit" | "idle" | "roam" | "patrol";

function EntityRendererLoading() {
  const t = useTranslations("NpcProfile");
  return (
    <div className="relative min-h-0 w-full flex-1">
      <div className="pointer-events-none absolute inset-0 flex items-end justify-center px-4 pb-6">
        <p className="text-muted-foreground text-center text-[11px]">{t("entityLoading")}</p>
      </div>
    </div>
  );
}

const NpcEntityStage = dynamic(() => import("./npc-entity-stage").then((module) => module.NpcEntityStage), {
  ssr: false,
  loading: () => <EntityRendererLoading />,
});

function EntityTypePicker({
  value,
  items,
  onChange,
}: {
  value: string;
  items: NpcEntityTypeOption[];
  onChange: (value: string) => void;
}) {
  const t = useTranslations("NpcProfile");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = items.find((item) => item.value === value);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.value.toLowerCase().includes(q) ||
        item.aliases.some((alias) => alias.toLowerCase().includes(q)),
    );
  }, [items, query]);
  const groups = useMemo(() => {
    const grouped = new Map<string, NpcEntityTypeOption[]>();
    for (const item of matches) grouped.set(item.category, [...(grouped.get(item.category) ?? []), item]);
    return [...grouped.entries()];
  }, [matches]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t("typeLabel")}
          className="bg-surface-raised flex h-11 w-full items-center justify-between gap-2 rounded-full px-4 text-sm transition-[color,box-shadow] outline-none focus-visible:ring-ring/50 focus-visible:ring-[3px]"
        >
          <span className="truncate">{selected?.label ?? npcEntityTypeLabel(value, items, t("unsupportedType"))}</span>
          <ChevronDown className="text-muted-foreground size-4 shrink-0" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={t("typeListLabel")}
        className="bg-popover text-popover-foreground w-[var(--radix-popover-trigger-width)] rounded-[28px] p-2"
      >
        <div className="relative mb-2">
          <Search className="text-muted-foreground absolute top-1/2 left-3 size-3.5 -translate-y-1/2" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("searchTypes")}
            className="h-8 pl-9 text-xs"
          />
        </div>
        <div className="max-h-64 space-y-1 overflow-y-auto">
          {matches.length === 0 ? (
            <p className="text-muted-foreground px-2 py-1.5 text-xs">{t("noTypeFound")}</p>
          ) : (
            groups.map(([category, categoryItems]) => (
              <div key={category} className="not-last:mb-2">
                <p className="text-muted-foreground px-3 py-1 text-[11px] font-medium uppercase">{category}</p>
                {categoryItems.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => {
                      onChange(item.value);
                      setOpen(false);
                      setQuery("");
                    }}
                    className={cn(
                      "hover:bg-muted flex w-full items-center gap-2 rounded-full px-3 py-1.5 text-left text-xs transition-colors duration-[var(--duration-quick)]",
                      item.value === value && "bg-muted",
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.value === value ? <Check className="size-3.5 shrink-0" aria-hidden /> : null}
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function NpcProfile({
  serverId,
  index,
  override,
  defaults,
  config,
  interactionsHref,
  patrolAnchor = null,
  patrolMap = null,
  patrolPolygon = null,
  worldKey = "world",
  variant = "inhabitant",
  onPatch,
}: {
  serverId: string;
  index: number;
  override: Override | undefined;
  defaults: CrowdDefaults;
  config: Record<string, unknown>;
  /** Link to the NPC page or population Flow where interactions are authored. */
  interactionsHref: string;
  patrolAnchor?: { x: number; z: number; label: string } | null;
  patrolMap?: WorldMap | null;
  patrolPolygon?: Array<{ x: number; z: number }> | null;
  worldKey?: string;
  variant?: "inhabitant" | "point";
  onPatch: (patch: OverridePatch) => void;
}) {
  const t = useTranslations("NpcProfile");
  const terms = useNpcSheetTerms();
  const language = useLocale();
  const isPoint = variant === "point";
  const skin = override?.skin ?? "";
  const skinSource = readNpcSkinSource(override?.skinSource, override?.skin);
  const stageRef = useRef<HTMLDivElement>(null);
  const [display, setDisplay] = useState<SkinDisplay>(DEFAULT_DISPLAY);
  const [patrolEditorOpen, setPatrolEditorOpen] = useState(false);
  const [skinPreviewOpen, setSkinPreviewOpen] = useState(false);
  const [skinPreviewCandidate, setSkinPreviewCandidate] = useState<SkinPreviewCandidate | null>(null);
  const authoredName = override?.name ?? "";
  const [nameDraft, setNameDraft] = useState(authoredName);
  const [skinMethod, setSkinMethod] = useState<"mojang-account" | "preset">(skinSource?.type ?? "mojang-account");

  useEffect(() => {
    setNameDraft(authoredName);
  }, [authoredName]);
  const capabilities = useNpcCapabilities(serverId);
  const appliedPreset = usePresetSkin(skinSource?.type === "preset" ? skinSource.presetKey : null);
  useEffect(() => {
    setSkinMethod(skinSource?.type ?? "mojang-account");
  }, [index, skinSource?.type]);

  const properties = override?.properties ?? {};
  const scaleProperty = properties["theatron:npc.appearance.scale"];
  const effectiveNpcScale = resolveNpcScaleFromProperty(scaleProperty);
  const entityTypeProperty = properties["theatron:npc.identity.entity-type"];
  const entityType =
    entityTypeProperty && "value" in entityTypeProperty && typeof entityTypeProperty.value === "string"
      ? entityTypeProperty.value
      : "minecraft:player";
  const authoringProfile = useMemo(() => npcEntityAuthoringProfile(entityType), [entityType]);
  const canEquip = (authoringProfile?.equipmentSlots.length ?? 0) > 0;
  const canCarryInventory = authoringProfile?.inventory === "usable";
  const canUseCombatGoals = authoringProfile?.combat.some((mode) => mode !== "passive") ?? false;
  const canUseMovement = authoringProfile?.genericPropertyKeys.includes("theatron:npc.navigation.wander") ?? false;
  const canEditGlow = authoringProfile?.genericPropertyKeys.includes("theatron:npc.appearance.glow") ?? false;
  const npcPreview = useMemo(() => resolveNpcPreview({ entityType }), [entityType]);
  const entityTypeItems = useMemo(
    () =>
      buildNpcEntityTypeOptions(
        capabilities.data?.catalog.entityTypeDescriptors ?? NPC_ENTITY_TYPE_CATALOG,
        entityType,
        { language, unsupported: t("unsupportedType"), legacyCategory: t("legacyCategory") },
      ),
    [capabilities.data?.catalog.entityTypeDescriptors, entityType, language, t],
  );
  const canEditScale = npcScaleControlAvailable(
    entityType,
    capabilities.data?.source,
    capabilities.data?.catalog.properties ?? [],
  );
  const handleSkinPreviewChange = useCallback((candidate: SkinPreviewCandidate) => {
    setSkinPreviewCandidate(candidate);
  }, []);
  const equipment: Equipment = readEquipment(override?.equipment);

  const character = override?.character ?? null;
  const movement = override?.movement ?? null;
  const speed = override?.speed ?? null;
  const pause = override?.pauseSeconds ?? null;
  const pose = override?.pose ?? null;
  const patrol = readPatrolRoute(override?.patrol);
  const movementChoice = (movement ?? (isPoint ? "idle" : "inherit")) as MovementChoice;
  const pointMovementValue: NpcPointMovementValue = {
    movement: movementChoice === "roam" || movementChoice === "patrol" ? movementChoice : "idle",
    roamRadius: override?.roamRadius ?? DEFAULT_NPC_POINT.roamRadius,
    speed: speed === "slow" || speed === "fast" ? speed : "normal",
    pauseSeconds: pause ?? DEFAULT_NPC_POINT.pauseSeconds,
    patrol,
  };
  const poseStatic = (pose ?? "stand") !== "stand";
  const setDisplayField = <K extends keyof SkinDisplay>(key: K, value: SkinDisplay[K]) =>
    setDisplay((d) => ({ ...d, [key]: value }));

  const movementOptions = useMemo(
    () => [
      { value: "inherit", label: t("inherit") },
      ...MOVEMENTS.map((m) => ({ value: m as string, label: terms.movement(m) })),
    ],
    [t, terms],
  );

  const setMovementMode = (mode: string) => {
    if (mode === "inherit") {
      onPatch({ movement: null, patrol: patrol ? { ...patrol, enabled: false } : null });
      return;
    }
    if (mode === "patrol") {
      onPatch({
        movement: "patrol",
        patrol: { ...(patrol ?? { points: [], pauseSeconds: 2, enabled: false }), enabled: true },
      });
      if (patrolAnchor) setPatrolEditorOpen(true);
      return;
    }
    onPatch({ movement: mode, patrol: patrol ? { ...patrol, enabled: false } : null });
  };

  const setMovementPause = (raw: string) => {
    const nextValue = raw === "" ? null : Math.max(0, Math.min(120, Number.parseInt(raw, 10) || 0));
    onPatch({ pauseSeconds: nextValue });
  };

  const previewSource = skinPreviewOpen ? skinPreviewCandidate?.source : null;
  const appliedMojangSkin = skinSource?.type === "mojang-account" ? skinSource.username : skin;
  const stageSkin = previewSource?.type === "mojang-account" ? previewSource.username : appliedMojangSkin;
  const stageSkinUrl =
    previewSource?.type === "preset"
      ? (skinPreviewCandidate?.sourceUrl ??
        (skinSource?.type === "preset" && previewSource.presetKey === skinSource.presetKey
          ? appliedPreset.data?.sourceUrl
          : undefined))
      : previewSource
        ? undefined
        : appliedPreset.data?.sourceUrl;

  return (
    <div ref={stageRef} className="relative min-h-0 flex-1 overflow-hidden">
      <Image
        src={minecraftBackground}
        fill
        sizes="(min-width: 1024px) 50vw, 100vw"
        alt=""
        aria-hidden
        className="pointer-events-none absolute inset-0 size-full scale-105 object-cover"
      />
      <div
        aria-hidden
        className="from-background/75 via-background/45 to-background/90 pointer-events-none absolute inset-0 bg-gradient-to-b backdrop-blur-[3px]"
      />

      <div className="absolute inset-0 flex">
        {npcPreview.status === "ready" && npcPreview.renderer === "player-skin" ? (
          <SkinStage
            skin={stageSkin}
            skinUrlOverride={stageSkinUrl}
            display={display}
            scale={effectiveNpcScale}
            onCapeAvailable={() => {}}
          />
        ) : npcPreview.status === "ready" && npcPreview.renderer === "entity-3d" ? (
          <NpcEntityStage modelKey={npcPreview.modelKey} rotate={display.rotate} />
        ) : (
          <NpcPreviewUnavailable typeName={npcEntityTypeLabel(entityType, entityTypeItems, t("unsupportedType"))} />
        )}
      </div>

      <CrossFade
        contentKey={skinPreviewOpen && entityType === "minecraft:player" ? "skin" : "hud"}
        className="pointer-events-none absolute inset-0"
      >
        {skinPreviewOpen && entityType === "minecraft:player" ? (
          <SkinPreviewMode
            initialSource={skinSource}
            constraintsRef={stageRef}
            onPreviewChange={handleSkinPreviewChange}
            onCancel={() => {
              setSkinPreviewOpen(false);
              setSkinPreviewCandidate(null);
            }}
            onApply={(source) => {
              onPatch({
                skinSource: source,
                skin: source.type === "mojang-account" ? source.username : null,
              });
              setSkinMethod(source.type);
              setSkinPreviewOpen(false);
              setSkinPreviewCandidate(null);
            }}
          />
        ) : (
          <>
            {canEquip ? (
              <div className="pointer-events-none absolute inset-x-0 bottom-6 flex justify-center">
                <div className="pointer-events-auto">
                  <EquipmentHud
                    serverId={serverId}
                    equipment={equipment}
                    onChange={(next) => onPatch({ equipment: next })}
                  />
                </div>
              </div>
            ) : null}

            <FloatingPanel
              icon={Eye}
              title={t("visualSettings")}
              initial={{ top: 24, left: 24 }}
              width={430}
              fill
              constraintsRef={stageRef}
              initialOpen
            >
              <div className="space-y-4 pt-1">
                <Field label={t("typeLabel")}>
                  <EntityTypePicker
                    items={entityTypeItems}
                    value={entityType}
                    onChange={(value) => {
                      const nextPatch: OverridePatch = {
                        properties: {
                          ...properties,
                          "theatron:npc.identity.entity-type": {
                            type: "namespaced-key",
                            value: value as NamespacedKey,
                          },
                        },
                      };
                      onPatch(nextPatch);
                    }}
                  />
                </Field>
                <Field label={t("name")}>
                  <Input
                    aria-label={t("nameAria")}
                    value={nameDraft}
                    placeholder={defaults.genericName}
                    onChange={(event) => {
                      const nextName = event.target.value;
                      setNameDraft(nextName);
                      if (nextName) onPatch({ name: nextName });
                    }}
                    onBlur={() => {
                      if (!nameDraft) setNameDraft(authoredName);
                    }}
                  />
                </Field>
                {entityType === "minecraft:player" ? (
                  <Tabs
                    value={skinMethod}
                    onValueChange={(value) => setSkinMethod(value as "mojang-account" | "preset")}
                  >
                    <TabsList className="w-full">
                      <TabsTrigger value="mojang-account">{t("mojangAccount")}</TabsTrigger>
                      <TabsTrigger value="preset">{t("catalog")}</TabsTrigger>
                    </TabsList>
                    <TabsContent value="mojang-account">
                      <Field label={t("skinUsername")}>
                        <Input
                          value={appliedMojangSkin}
                          placeholder={t("skinPlaceholder")}
                          onChange={(e) =>
                            onPatch({
                              skin: e.target.value || null,
                              skinSource: e.target.value ? { type: "mojang-account", username: e.target.value } : null,
                            })
                          }
                        />
                      </Field>
                    </TabsContent>
                    <TabsContent value="preset">
                      <Button
                        type="button"
                        variant="secondary"
                        className="w-full"
                        onClick={() => {
                          setSkinPreviewCandidate({
                            source: skinSource?.type === "preset" ? skinSource : { type: "preset", presetKey: "" },
                          });
                          setSkinPreviewOpen(true);
                        }}
                      >
                        {t("openSkinCatalog")}
                      </Button>
                    </TabsContent>
                  </Tabs>
                ) : null}
              </div>

              {canEditScale ? (
                <NpcSizeControl
                  value={scaleProperty}
                  onChange={(next) => {
                    const nextProperties = { ...properties };
                    if (next) nextProperties["theatron:npc.appearance.scale"] = next;
                    else delete nextProperties["theatron:npc.appearance.scale"];
                    onPatch({ properties: nextProperties });
                  }}
                />
              ) : null}

              <div className="border-border mt-5 space-y-4 border-t pt-4">
                {entityType === "minecraft:player" ? (
                  <ToggleRow label={t("autoRotate")}>
                    <Switch
                      aria-label={t("autoRotate")}
                      checked={display.rotate}
                      onCheckedChange={(v) => setDisplayField("rotate", v)}
                    />
                  </ToggleRow>
                ) : null}

                <NpcAppearancePanel
                  lookClose={override?.lookClose ?? null}
                  pose={pose}
                  nameplate={override?.nameplate ?? null}
                  glowControl={
                    canEditGlow ? (
                      <NpcGlowControl
                        value={properties["theatron:npc.appearance.glow"]}
                        onUpdate={(next) =>
                          onPatch({
                            properties: { ...properties, "theatron:npc.appearance.glow": next },
                          })
                        }
                      />
                    ) : null
                  }
                  onPatch={onPatch}
                />
              </div>
              <NpcPropertySections
                serverId={serverId}
                entityType={entityType as NamespacedKey}
                surface="appearance"
                values={properties}
                excludedKeys={[
                  "theatron:npc.appearance.scale",
                  ...(canEditGlow ? ["theatron:npc.appearance.glow" as const] : []),
                ]}
                onChange={(next) => onPatch({ properties: next })}
              />
            </FloatingPanel>

            <FloatingPanel
              icon={Gauge}
              title={t("traits")}
              initial={{ top: 24, right: 24 }}
              width={380}
              fill
              constraintsRef={stageRef}
              initialOpen
            >
              <div className="space-y-4 pt-1">
                {canUseMovement ? (
                  isPoint ? (
                    <NpcPointMovementControls
                      value={pointMovementValue}
                      onChange={(next) => onPatch(next)}
                      patrolAnchorAvailable={Boolean(patrolAnchor)}
                      onOpenPatrol={() => {
                        if (patrolAnchor) setPatrolEditorOpen(true);
                      }}
                    />
                  ) : (
                    <>
                      <Field label={t("movement")} hint={poseStatic ? terms.t("posedNoWalk") : undefined}>
                        <Segmented value={movementChoice} onChange={setMovementMode} options={movementOptions} />
                      </Field>
                      {movementChoice === "roam" || movementChoice === "patrol" ? (
                        <>
                          <Field label={t("speed")}>
                            <Segmented
                              value={speed ?? "inherit"}
                              onChange={(v) => onPatch({ speed: v === "inherit" ? null : v })}
                              options={[
                                { value: "inherit", label: t("inherit") },
                                ...SPEEDS.map((s) => ({ value: s as string, label: terms.speed(s) })),
                              ]}
                            />
                          </Field>
                          <Field label={t("pause")}>
                            <Input
                              type="number"
                              inputMode="numeric"
                              min={0}
                              max={120}
                              value={pause ?? ""}
                              placeholder={t("pausePlaceholder")}
                              className="h-9"
                              onChange={(e) => setMovementPause(e.target.value)}
                            />
                          </Field>
                        </>
                      ) : null}
                    </>
                  )
                ) : null}
              </div>
              {isPoint ? null : (
                <div className={cn(canUseMovement ? "border-border mt-5 border-t pt-4" : "pt-1")}>
                  <Field label={t("temperament")}>
                    <Segmented
                      value={character ?? "mixed"}
                      columns={3}
                      onChange={(v) => onPatch({ character: v === "mixed" ? null : v })}
                      options={[
                        { value: "mixed", label: terms.character("mixed") },
                        ...CHARACTERS.map((c) => ({ value: c as string, label: terms.character(c) })),
                      ]}
                    />
                  </Field>
                </div>
              )}

              {canUseCombatGoals ? (
                <div className="border-border mt-5 border-t pt-4">
                  <NpcGoalPanel
                    goal={readGoal(override?.goal)}
                    crowdGoal={readGoal(config.goal) ?? DEFAULT_GOAL}
                    allowInherit={!isPoint}
                    bare
                    onChange={(next) => onPatch({ goal: next })}
                  />
                </div>
              ) : null}
              <NpcPropertySections
                serverId={serverId}
                entityType={entityType as NamespacedKey}
                surface="behavior"
                values={properties}
                excludedKeys={["theatron:npc.identity.entity-type"]}
                onChange={(next) => onPatch({ properties: next })}
              />
            </FloatingPanel>

            <FloatingPanel
              icon={MessageCircle}
              title={t("interactions")}
              initial={{ top: 68, right: 430 }}
              width={390}
              constraintsRef={stageRef}
            >
              <p className="text-muted-foreground text-xs">{t("interactionsHint")}</p>
              <Button asChild size="sm" className="mt-3 w-full">
                <Link href={interactionsHref}>{t("openFlow")}</Link>
              </Button>
            </FloatingPanel>

            {canCarryInventory ? (
              <FloatingPanel
                icon={Backpack}
                title={t("inventory")}
                initial={{ top: 24, right: 430 }}
                width={430}
                constraintsRef={stageRef}
              >
                <div className="pt-1">
                  <NpcInventoryGrid
                    serverId={serverId}
                    inventory={readInventory(override?.inventory)}
                    onChange={(next) => onPatch({ inventory: next })}
                  />
                </div>
              </FloatingPanel>
            ) : null}
            <Presence show={patrolEditorOpen && Boolean(patrolAnchor)} enter="fade" className="pointer-events-auto">
              {patrolEditorOpen && patrolAnchor ? (
                <PatrolRouteMapEditor
                  serverId={serverId}
                  map={patrolMap}
                  worldKey={worldKey}
                  anchor={patrolAnchor}
                  patrol={patrol}
                  allowedPolygon={patrolPolygon}
                  onChange={(next) => onPatch({ patrol: next })}
                  onClose={() => setPatrolEditorOpen(false)}
                />
              ) : null}
            </Presence>
          </>
        )}
      </CrossFade>
    </div>
  );
}
