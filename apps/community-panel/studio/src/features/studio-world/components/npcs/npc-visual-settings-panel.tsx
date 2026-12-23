"use client";

import type { RefObject } from "react";
import { useTranslations } from "next-intl";
import { Eye } from "lucide-react";
import type { NamespacedKey } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Field, ToggleRow, type Override, type OverridePatch } from "@/features/authoring-kernel/public";
import { FloatingPanel } from "./floating-panel";
import { NpcAppearancePanel } from "./npc-appearance-panel";
import { NpcEntityTypePicker } from "./npc-entity-type-picker";
import type { NpcEntityTypeOption } from "./npc-entity-types";
import { GLOW_PROPERTY_KEY, SCALE_PROPERTY_KEY } from "./npc-profile-model";
import { NpcGlowControl, NpcPropertySections } from "./npc-property-sections";
import { NpcSizeControl } from "./npc-size-control";

export type NpcSkinMethod = "mojang-account" | "preset";

export function NpcVisualSettingsPanel({
  serverId,
  entityType,
  entityTypeItems,
  override,
  properties,
  genericName,
  canEditScale,
  canEditGlow,
  nameDraft,
  authoredName,
  skinMethod,
  appliedMojangSkin,
  autoRotate,
  constraintsRef,
  onNameDraftChange,
  onSkinMethodChange,
  onOpenSkinCatalog,
  onAutoRotateChange,
  onPatch,
}: Readonly<{
  serverId: string;
  entityType: string;
  entityTypeItems: NpcEntityTypeOption[];
  override: Override | undefined;
  properties: NonNullable<Override["properties"]>;
  genericName: string;
  canEditScale: boolean;
  canEditGlow: boolean;
  nameDraft: string;
  authoredName: string;
  skinMethod: NpcSkinMethod;
  appliedMojangSkin: string;
  autoRotate: boolean;
  constraintsRef: RefObject<HTMLElement | null>;
  onNameDraftChange: (name: string) => void;
  onSkinMethodChange: (method: NpcSkinMethod) => void;
  onOpenSkinCatalog: () => void;
  onAutoRotateChange: (rotate: boolean) => void;
  onPatch: (patch: OverridePatch) => void;
}>) {
  const t = useTranslations("NpcProfile");

  return (
    <FloatingPanel
      icon={Eye}
      title={t("visualSettings")}
      initial={{ top: 24, left: 24 }}
      width={430}
      fill
      constraintsRef={constraintsRef}
      initialOpen={{ wide: true, narrow: true }}
    >
      <div className="space-y-4 pt-1">
        <Field label={t("typeLabel")}>
          <NpcEntityTypePicker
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
            placeholder={genericName}
            onChange={(event) => {
              const nextName = event.target.value;
              onNameDraftChange(nextName);
              if (nextName) onPatch({ name: nextName });
            }}
            onBlur={() => {
              if (!nameDraft) onNameDraftChange(authoredName);
            }}
          />
        </Field>
        {entityType === "minecraft:player" ? (
          <Tabs value={skinMethod} onValueChange={(value) => onSkinMethodChange(value as NpcSkinMethod)}>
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
              <Button type="button" variant="secondary" className="w-full" onClick={onOpenSkinCatalog}>
                {t("openSkinCatalog")}
              </Button>
            </TabsContent>
          </Tabs>
        ) : null}
      </div>

      {canEditScale ? (
        <NpcSizeControl
          value={properties[SCALE_PROPERTY_KEY]}
          onChange={(next) => {
            const nextProperties = { ...properties };
            if (next) nextProperties[SCALE_PROPERTY_KEY] = next;
            else delete nextProperties[SCALE_PROPERTY_KEY];
            onPatch({ properties: nextProperties });
          }}
        />
      ) : null}

      <div className="border-border mt-5 space-y-4 border-t pt-4">
        {entityType === "minecraft:player" ? (
          <ToggleRow label={t("autoRotate")}>
            <Switch aria-label={t("autoRotate")} checked={autoRotate} onCheckedChange={onAutoRotateChange} />
          </ToggleRow>
        ) : null}

        <NpcAppearancePanel
          lookClose={override?.lookClose ?? null}
          pose={override?.pose ?? null}
          nameplate={override?.nameplate ?? null}
          glowControl={
            canEditGlow ? (
              <NpcGlowControl
                value={properties[GLOW_PROPERTY_KEY]}
                onUpdate={(next) =>
                  onPatch({
                    properties: { ...properties, [GLOW_PROPERTY_KEY]: next },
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
        excludedKeys={[SCALE_PROPERTY_KEY, ...(canEditGlow ? [GLOW_PROPERTY_KEY] : [])]}
        onChange={(next) => onPatch({ properties: next })}
      />
    </FloatingPanel>
  );
}
