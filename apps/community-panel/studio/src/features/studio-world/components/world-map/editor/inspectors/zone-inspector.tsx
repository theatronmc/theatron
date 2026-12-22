import { MinecraftColorSelect as RegionColorSelect } from "@/features/studio-world/components/world-map/minecraft-color-select";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Settings2, Shield, Square, Swords, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DEFAULT_FLAGS,
  regionPresetFlags,
  regionPresetKind,
  regionPresetSelection,
  type MapZone,
  type ZoneKind,
  parentRegionOptions,
} from "@/features/authoring-kernel/public";
import { InspectorSection, InspectorField } from "@/features/studio-world/components/world-map/inspector-parts";
import { DestructiveConfirmButton } from "@/components/ui/destructive-confirm-button";
import { IconButton } from "@/components/ui/icon-button";
import { flowActionForZone } from "@/features/studio-world/components/world-map/flow-action-state";
import {
  RegionAuthoringActions,
  type RegionAuthoringSection,
} from "@/features/studio-world/components/world-map/region-authoring-actions";
import { RegionPolicySettings } from "@/features/studio-world/components/world-map/region-policy/settings";
import { REGION_PRESET_COLOR } from "@/features/studio-world/components/world-map/world-map-layers";

function zoneIconFor(kind: ZoneKind) {
  if (kind === "pvp") return Swords;
  return kind === "safe" || kind === "protected" ? Shield : Square;
}

export function ZoneInspector({
  serverId,
  zone,
  zones,
  onZone,
  onDelete,
  onClose,
  onOpenAuthoring,
  openingSection,
  flowPending,
}: Readonly<{
  serverId: string;
  zone: MapZone;
  zones: MapZone[];
  onZone: (id: string, patch: Partial<MapZone>) => void;
  onDelete: () => void;
  onClose?: () => void;
  onOpenAuthoring: (id: string, section: RegionAuthoringSection) => void;
  openingSection: RegionAuthoringSection | null;
  flowPending: boolean;
}>) {
  const closeLabel = useTranslations("UiSheet")("close");
  const t = useTranslations("MapEditor");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const ZoneIcon = zoneIconFor(zone.kind);
  const flowAction = flowActionForZone(zone.kind, {
    persisted: Boolean(zone.placementId),
    dirty: flowPending,
  });
  const flags = zone.flags ?? DEFAULT_FLAGS;
  const setPreset = (kind: ZoneKind) =>
    onZone(zone.id, {
      kind,
      flags: regionPresetFlags(kind, flags),
    });
  const byKey = new Map(zones.map((candidate) => [candidate.key, candidate]));
  const parentOptions = parentRegionOptions(zone, zones);
  return (
    <InspectorSection
      icon={ZoneIcon}
      title={t(`zoneKind.${zone.kind}`)}
      actions={
        onClose && (
          <IconButton size="sm" aria-label={closeLabel} onClick={onClose}>
            <X />
          </IconButton>
        )
      }
    >
      <div className="space-y-3">
        <p className="text-muted-foreground text-caption">{t("zone.hint")}</p>
        <InspectorField label={t("zone.name")}>
          <Input value={zone.label} onChange={(e) => onZone(zone.id, { label: e.target.value })} />
        </InspectorField>
        <InspectorField label={t("zone.preset")}>
          <Select
            value={regionPresetSelection(flags)}
            onValueChange={(value) => {
              if (value !== "custom") setPreset(value === "standard" ? "region" : (value as ZoneKind));
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" className="!shadow-none">
              <SelectItem value="standard">{t("zone.presets.standard")}</SelectItem>
              <SelectItem value="pvp">{t("zone.presets.pvp")}</SelectItem>
              <SelectItem value="safe">{t("zone.presets.safe")}</SelectItem>
              <SelectItem value="protected">{t("zone.presets.protected")}</SelectItem>
              <SelectItem value="custom" disabled>
                {t("zone.presets.custom")}
              </SelectItem>
            </SelectContent>
          </Select>
        </InspectorField>
        <InspectorField label={t("zone.color")}>
          <RegionColorSelect
            value={zone.color}
            presetColor={REGION_PRESET_COLOR[zone.kind]}
            onValueChange={(color) => onZone(zone.id, { color })}
          />
        </InspectorField>
        <InspectorField label={t("zone.parent")}>
          <Select
            value={zone.parentKey ?? "none"}
            onValueChange={(value) => {
              const parent = byKey.get(value);
              onZone(zone.id, {
                parentKey: value === "none" ? null : value,
                priority: parent ? Math.max(zone.priority ?? 0, parent.priority ?? 0) : zone.priority,
              });
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" className="!shadow-none">
              <SelectItem value="none">{t("zone.noParent")}</SelectItem>
              {parentOptions.map((candidate) => (
                <SelectItem key={candidate.key} value={candidate.key}>
                  {candidate.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </InspectorField>
        <InspectorField label={t("zone.priority")}>
          <Input
            type="number"
            value={zone.priority ?? 0}
            onChange={(event) => onZone(zone.id, { priority: Number.parseInt(event.target.value || "0", 10) })}
          />
        </InspectorField>
        <p className="text-muted-foreground text-xs">{t("zone.priorityHint")}</p>
        <Button variant="secondary" size="sm" className="w-full" onClick={() => setSettingsOpen(true)}>
          <Settings2 className="size-4" />
          {t("zone.settings")}
        </Button>
        {flowAction.state !== "hidden" ? (
          <RegionAuthoringActions
            disabled={flowAction.state === "save-required"}
            openingSection={openingSection}
            onOpen={(section) => onOpenAuthoring(zone.id, section)}
          />
        ) : null}

        <RegionPolicySettings
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          value={flags}
          serverId={serverId}
          parentLabel={zone.parentKey ? byKey.get(zone.parentKey)?.label : undefined}
          onChange={(next) => onZone(zone.id, { flags: next, kind: regionPresetKind(next) })}
        />
        <div className="mt-6 space-y-2">
          <DestructiveConfirmButton
            variant="destructive"
            className="w-full"
            label={t("zone.delete")}
            title={t("zone.deleteTitle", { name: zone.label || t(`zoneKind.${zone.kind}`) })}
            consequences={[t("zone.deleteConsequenceMap"), t("zone.deleteConsequenceUndo")]}
            onConfirm={onDelete}
            testId="zone-delete"
          />
        </div>
      </div>
    </InspectorSection>
  );
}
