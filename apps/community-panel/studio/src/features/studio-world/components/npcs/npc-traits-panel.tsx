"use client";

import { useMemo, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { Gauge } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/components/ui/utils";
import {
  Field,
  Segmented,
  NpcGoalPanel,
  CHARACTERS,
  DEFAULT_GOAL,
  MOVEMENTS,
  SPEEDS,
  readGoal,
  type Override,
  type OverridePatch,
} from "@/features/authoring-kernel/public";
import type { NamespacedKey } from "@apeyron-engineering/shared-types";
import { FloatingPanel } from "./floating-panel";
import { NpcPointMovementControls } from "./npc-point-movement-controls";
import { npcMovementState } from "./npc-profile-model";
import { NpcPropertySections } from "./npc-property-sections";
import { useNpcSheetTerms } from "./npc-sheet-terms";

export function NpcTraitsPanel({
  serverId,
  entityType,
  override,
  properties,
  config,
  isPoint,
  canUseMovement,
  canUseCombatGoals,
  patrolAnchorAvailable,
  constraintsRef,
  onOpenPatrol,
  onPatch,
}: {
  serverId: string;
  entityType: string;
  override: Override | undefined;
  properties: NonNullable<Override["properties"]>;
  config: Record<string, unknown>;
  isPoint: boolean;
  canUseMovement: boolean;
  canUseCombatGoals: boolean;
  patrolAnchorAvailable: boolean;
  constraintsRef: RefObject<HTMLElement | null>;
  onOpenPatrol: () => void;
  onPatch: (patch: OverridePatch) => void;
}) {
  const t = useTranslations("NpcProfile");
  const terms = useNpcSheetTerms();
  const { speed, pause, patrol, movementChoice, pointMovementValue, poseStatic } = npcMovementState(override, isPoint);
  const character = override?.character ?? null;

  const movementOptions = useMemo(
    () => [
      { value: "inherit", label: t("inherit") },
      ...MOVEMENTS.map((m) => ({ value: m, label: terms.movement(m) })),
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
      onOpenPatrol();
      return;
    }
    onPatch({ movement: mode, patrol: patrol ? { ...patrol, enabled: false } : null });
  };

  const setMovementPause = (raw: string) => {
    const nextValue = raw === "" ? null : Math.max(0, Math.min(120, Number.parseInt(raw, 10) || 0));
    onPatch({ pauseSeconds: nextValue });
  };

  return (
    <FloatingPanel
      icon={Gauge}
      title={t("traits")}
      initial={{ top: 24, right: 24 }}
      width={380}
      fill
      constraintsRef={constraintsRef}
      initialOpen
    >
      <div className="space-y-4 pt-1">
        {canUseMovement ? (
          isPoint ? (
            <NpcPointMovementControls
              value={pointMovementValue}
              onChange={(next) => onPatch(next)}
              patrolAnchorAvailable={patrolAnchorAvailable}
              onOpenPatrol={onOpenPatrol}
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
                        ...SPEEDS.map((s) => ({ value: s, label: terms.speed(s) })),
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
                ...CHARACTERS.map((c) => ({ value: c, label: terms.character(c) })),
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
  );
}
