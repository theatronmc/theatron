"use client";

import { useTranslations } from "next-intl";
import type { TourCopy, TourDefinition, TourStepDef } from "./use-guided-tour";

const STUDIO_TOUR_STEPS = [
  { id: "mapTools", target: "studio-map-tools", placement: "bottom" },
  { id: "npcs", target: "studio-rail-npcs", placement: "right" },
  { id: "flow", target: "studio-rail-flow", placement: "right" },
  { id: "publish", target: "studio-rail-publish", placement: "right" },
] as const satisfies readonly TourStepDef[];

export type StudioTourStepId = (typeof STUDIO_TOUR_STEPS)[number]["id"];

export const STUDIO_TOUR = {
  tour: "studio_tour",
  storageKey: "theatron:studio-tour:v1",
  steps: STUDIO_TOUR_STEPS,
  minWidth: 1024, // The Studio rail targets appear at lg.
} as const satisfies TourDefinition;

/**
 * The `data-tour` of a Studio rail entry: `studio/npcs` is `studio-rail-npcs`.
 *
 * @public
 */
export function studioRailTarget(segment: string): string {
  return `studio-rail-${segment.split("/").pop()}`;
}

export function useStudioTourCopy(): TourCopy<StudioTourStepId> {
  const t = useTranslations("StudioTour");
  return {
    inviteTitle: t("inviteTitle"),
    inviteBody: t("inviteBody"),
    step: (id) => ({ title: t(`steps.${id}.title`), body: t(`steps.${id}.body`) }),
  };
}
