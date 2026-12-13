"use client";

import { useTranslations } from "next-intl";
import type { TourCopy, TourDefinition, TourStepDef } from "@/components/tour/use-guided-tour";

const FLOW_TOUR_STEPS = [
  { id: "pages", target: "flow-pages", placement: "right" },
  { id: "addNode", target: "flow-add-node", placement: "bottom" },
  { id: "canvas", target: "flow-canvas", placement: "bottom-end" },
  { id: "storyStates", target: "flow-story-state", placement: "right" },
  { id: "save", target: "flow-save", placement: "bottom" },
] as const satisfies readonly TourStepDef[];

export type FlowTourStepId = (typeof FLOW_TOUR_STEPS)[number]["id"];

export const FLOW_TOUR = {
  tour: "flow_tour",
  storageKey: "theatron:flow-tour:v1",
  steps: FLOW_TOUR_STEPS,
  minWidth: 1024,
} as const satisfies TourDefinition;

export const FLOW_TOUR_ZOOM_STEP: FlowTourStepId = "canvas";

export function useFlowTourCopy(): TourCopy<FlowTourStepId> {
  const t = useTranslations("FlowTour");
  const nodes = useTranslations("FlowNodes");
  const names = {
    rightClick: nodes("kinds.event-npc-right-click.label"),
    regionEnter: nodes("kinds.event-region-enter.label"),
    sendMessage: nodes("kinds.action-message.label"),
    giveItem: nodes("kinds.action-player-give-item.label"),
    openDialogue: nodes("kinds.action-conversation.label"),
    condition: nodes("kinds.condition-comparison.label"),
    changeStoryState: nodes("kinds.action-variable-set.label"),
  };
  return {
    inviteTitle: t("inviteTitle"),
    inviteBody: t("inviteBody"),
    step: (id) => ({ title: t(`steps.${id}.title`), body: t(`steps.${id}.body`, names) }),
  };
}
