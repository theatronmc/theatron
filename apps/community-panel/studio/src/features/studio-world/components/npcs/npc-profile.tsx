"use client";

import Image from "next/image";
import { Presence } from "@apeyron-engineering/shared-components/motion";
import { CrossFade } from "@/components/motion/cross-fade";
import { minecraftBackdrop as minecraftBackground } from "@/components/ui/assets";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { useLocale, useTranslations } from "next-intl";
import Link from "@/components/navigation/guarded-link";
import { Backpack, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  useNpcCapabilities,
  readEquipment,
  readInventory,
  readPatrolRoute,
  type CrowdDefaults,
  type Equipment,
  type Override,
  type OverridePatch,
  type WorldMap,
} from "@/features/authoring-kernel/public";
import { SkinStage } from "@/components/minecraft/skin-stage";
import { DEFAULT_DISPLAY, type SkinDisplay } from "@/components/minecraft/skin-display";
import { NpcInventoryGrid } from "./npc-inventory-grid";
import { EquipmentHud } from "./equipment-hud";
import { FloatingPanel } from "./floating-panel";
import { NpcPreviewUnavailable } from "./npc-preview-unavailable";
import { resolveNpcPreview } from "./npc-preview-provider";
import { buildNpcEntityTypeOptions, npcEntityTypeLabel } from "./npc-entity-types";
import { usePresetSkin } from "@/api/preset-skins";
import { NPC_ENTITY_TYPE_CATALOG, readNpcSkinSource } from "@apeyron-engineering/shared-types";
import { PatrolRouteMapEditor } from "./patrol-route-map-editor";
import { SkinPreviewMode, type SkinPreviewCandidate } from "./skin-preview-mode";
import { npcScaleControlAvailable, resolveNpcScaleFromProperty } from "@/components/minecraft/npc-scale-model";
import { npcAuthoringAbilities, readNpcEntityType, SCALE_PROPERTY_KEY } from "./npc-profile-model";
import { NpcTraitsPanel } from "./npc-traits-panel";
import { NpcVisualSettingsPanel, type NpcSkinMethod } from "./npc-visual-settings-panel";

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
}: Readonly<{
  serverId: string;
  index: number;
  override: Override | undefined;
  defaults: CrowdDefaults;
  config: Record<string, unknown>;
  interactionsHref: string;
  patrolAnchor?: { x: number; z: number; label: string } | null;
  patrolMap?: WorldMap | null;
  patrolPolygon?: Array<{ x: number; z: number }> | null;
  worldKey?: string;
  variant?: "inhabitant" | "point";
  onPatch: (patch: OverridePatch) => void;
}>) {
  const t = useTranslations("NpcProfile");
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
  const [skinMethod, setSkinMethod] = useState<NpcSkinMethod>(skinSource?.type ?? "mojang-account");

  useEffect(() => {
    setNameDraft(authoredName);
  }, [authoredName]);
  const capabilities = useNpcCapabilities(serverId);
  const appliedPreset = usePresetSkin(skinSource?.type === "preset" ? skinSource.presetKey : null);
  useEffect(() => {
    setSkinMethod(skinSource?.type ?? "mojang-account");
  }, [index, skinSource?.type]);

  const properties = override?.properties ?? {};
  const effectiveNpcScale = resolveNpcScaleFromProperty(properties[SCALE_PROPERTY_KEY]);
  const entityType = readNpcEntityType(properties);
  const { canEquip, canCarryInventory, canUseCombatGoals, canUseMovement, canEditGlow } = useMemo(
    () => npcAuthoringAbilities(entityType),
    [entityType],
  );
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
  const patrol = readPatrolRoute(override?.patrol);

  const openPatrolEditor = () => {
    if (patrolAnchor) setPatrolEditorOpen(true);
  };

  const previewSource = skinPreviewOpen ? skinPreviewCandidate?.source : null;
  const appliedMojangSkin = skinSource?.type === "mojang-account" ? skinSource.username : skin;
  const stageSkin = previewSource?.type === "mojang-account" ? previewSource.username : appliedMojangSkin;
  const appliedPresetUrl =
    skinSource?.type === "preset" &&
    previewSource?.type === "preset" &&
    previewSource.presetKey === skinSource.presetKey
      ? appliedPreset.data?.sourceUrl
      : undefined;
  let stageSkinUrl: string | undefined;
  if (previewSource?.type === "preset") stageSkinUrl = skinPreviewCandidate?.sourceUrl ?? appliedPresetUrl;
  else if (!previewSource) stageSkinUrl = appliedPreset.data?.sourceUrl;

  let stage: ReactNode;
  if (npcPreview.status === "ready" && npcPreview.renderer === "player-skin") {
    stage = (
      <SkinStage
        skin={stageSkin}
        skinUrlOverride={stageSkinUrl}
        display={display}
        scale={effectiveNpcScale}
        onCapeAvailable={() => {}}
      />
    );
  } else if (npcPreview.status === "ready" && npcPreview.renderer === "entity-3d") {
    stage = <NpcEntityStage modelKey={npcPreview.modelKey} rotate={display.rotate} />;
  } else {
    stage = <NpcPreviewUnavailable typeName={npcEntityTypeLabel(entityType, entityTypeItems, t("unsupportedType"))} />;
  }

  return (
    <div data-slot="npc-profile-stage" className="relative min-h-0 flex-1 overflow-hidden">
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

      <div className="absolute inset-0 flex">{stage}</div>

      <div
        ref={stageRef}
        data-slot="npc-profile-panels"
        className="pointer-events-none absolute inset-x-0 top-(--workspace-header-height) bottom-0"
      >
        <CrossFade
          contentKey={skinPreviewOpen && entityType === "minecraft:player" ? "skin" : "hud"}
          className="pointer-events-none absolute inset-0 max-lg:flex max-lg:flex-col max-lg:items-center max-lg:gap-3 max-lg:overflow-y-auto max-lg:p-3 max-lg:pb-[calc(5.5rem+env(safe-area-inset-bottom))]"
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
                <div className="pointer-events-none flex justify-center max-lg:order-last max-lg:mt-3 lg:absolute lg:inset-x-0 lg:bottom-6">
                  <div className="pointer-events-auto">
                    <EquipmentHud
                      serverId={serverId}
                      equipment={equipment}
                      onChange={(next) => onPatch({ equipment: next })}
                    />
                  </div>
                </div>
              ) : null}

              <NpcVisualSettingsPanel
                serverId={serverId}
                entityType={entityType}
                entityTypeItems={entityTypeItems}
                override={override}
                properties={properties}
                genericName={defaults.genericName}
                canEditScale={canEditScale}
                canEditGlow={canEditGlow}
                nameDraft={nameDraft}
                authoredName={authoredName}
                skinMethod={skinMethod}
                appliedMojangSkin={appliedMojangSkin}
                autoRotate={display.rotate}
                constraintsRef={stageRef}
                onNameDraftChange={setNameDraft}
                onSkinMethodChange={setSkinMethod}
                onOpenSkinCatalog={() => {
                  setSkinPreviewCandidate({
                    source: skinSource?.type === "preset" ? skinSource : { type: "preset", presetKey: "" },
                  });
                  setSkinPreviewOpen(true);
                }}
                onAutoRotateChange={(rotate) => setDisplay((d) => ({ ...d, rotate }))}
                onPatch={onPatch}
              />

              <NpcTraitsPanel
                serverId={serverId}
                entityType={entityType}
                override={override}
                properties={properties}
                config={config}
                isPoint={isPoint}
                canUseMovement={canUseMovement}
                canUseCombatGoals={canUseCombatGoals}
                patrolAnchorAvailable={Boolean(patrolAnchor)}
                constraintsRef={stageRef}
                onOpenPatrol={openPatrolEditor}
                onPatch={onPatch}
              />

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
    </div>
  );
}
