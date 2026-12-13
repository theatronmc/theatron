"use client";

import { MapPinned, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RangeSlider } from "@/components/ui/range-slider";
import {
  DEFAULT_PATROL_ROUTE,
  SPEEDS,
  type PatrolRoute,
  type NpcMovement,
  type NpcPointMovementControlsProps,
  type NpcPointMovementValue,
  Field,
  Segmented,
} from "@/features/authoring-kernel/public";
import { useNpcSheetTerms } from "./npc-sheet-terms";

const POINT_MOVEMENTS: NpcMovement[] = ["idle", "roam", "patrol"];

function patrolRouteWithDefaults(route: PatrolRoute | null): PatrolRoute {
  return route ?? DEFAULT_PATROL_ROUTE;
}

export function NpcPointMovementControls({
  value,
  onChange,
  patrolAnchorAvailable,
  onOpenPatrol,
  showPatrolRoute = true,
}: NpcPointMovementControlsProps) {
  const t = useTranslations("NpcPointMovement");
  const terms = useNpcSheetTerms();
  const set = <K extends keyof NpcPointMovementValue>(
    key: K,
    nextValue: NpcPointMovementValue[K],
  ) => onChange({ ...value, [key]: nextValue });

  const setMovement = (movement: NpcMovement) => {
    if (movement === "patrol") {
      onChange({
        ...value,
        movement,
        patrol: { ...patrolRouteWithDefaults(value.patrol), enabled: true },
      });
      return;
    }
    onChange({
      ...value,
      movement,
      patrol: value.patrol ? { ...value.patrol, enabled: false } : null,
    });
  };

  const setPause = (raw: string) => {
    const pauseSeconds = Math.max(
      0,
      Math.min(120, Number.parseInt(raw, 10) || 0),
    );
    if (value.movement === "patrol") {
      onChange({
        ...value,
        patrol: {
          ...patrolRouteWithDefaults(value.patrol),
          enabled: true,
          pauseSeconds,
        },
      });
      return;
    }
    set("pauseSeconds", pauseSeconds);
  };

  const route = patrolRouteWithDefaults(value.patrol);
  const routeComplete = route.points.length >= 2;

  return (
    <div className="space-y-4">
      <Field label={t("movement")}>
        <Segmented
          value={value.movement}
          onChange={setMovement}
          options={POINT_MOVEMENTS.map((movement) => ({
            value: movement,
            label: terms.movement(movement),
          }))}
        />
      </Field>

      {value.movement === "roam" ? (
        <Field
          label={t("roamRadius", { count: value.roamRadius })}
          hint={t("roamRadiusHint")}
        >
          <RangeSlider
            min={1}
            max={64}
            step={1}
            value={value.roamRadius}
            aria-label={t("roamRadiusAria")}
            onChange={(event) => set("roamRadius", Number(event.target.value))}
          />
        </Field>
      ) : null}

      {value.movement !== "idle" ? (
        <>
          <Field label={t("speed")}>
            <Segmented
              value={value.speed}
              columns={3}
              onChange={(speed) => set("speed", speed)}
              options={SPEEDS.map((speed) => ({
                value: speed,
                label: terms.speed(speed),
              }))}
            />
          </Field>

          <Field label={t("pause")}>
            <Input
              type="number"
              inputMode="numeric"
              min={0}
              max={120}
              value={
                value.movement === "patrol"
                  ? route.pauseSeconds
                  : value.pauseSeconds
              }
              className="h-9"
              onChange={(event) => setPause(event.target.value)}
            />
          </Field>
        </>
      ) : null}

      {value.movement === "patrol" && showPatrolRoute ? (
        <div className="border-border mt-3 space-y-4 border-t pt-3">
          <div className="flex items-center gap-2 text-xs">
            <MapPinned className="text-primary size-4 shrink-0" aria-hidden />
            <span
              className={
                routeComplete ? "text-foreground" : "text-muted-foreground"
              }
            >
              {routeComplete
                ? t("points", { count: route.points.length })
                : t("addPoints")}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              className="min-w-0 flex-1"
              disabled={!patrolAnchorAvailable}
              onClick={onOpenPatrol}
            >
              <MapPinned className="size-4" aria-hidden />
              {t("openMap")}
            </Button>
            {route.points.length > 0 ? (
              <Button
                type="button"
                variant="destructive"
                size="icon"
                className="size-9 shrink-0 rounded-full"
                aria-label={t("clearRoute")}
                onClick={() => set("patrol", null)}
              >
                <Trash2 className="size-4" aria-hidden />
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
