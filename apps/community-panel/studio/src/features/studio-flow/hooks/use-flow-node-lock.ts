"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { flowNodeAvailability, flowNodeRequiredFeature } from "@apeyron-engineering/shared-types";
import { useWorkspacePolicy } from "@/api/workspace-policy";
import { useWorkspaceLimits, type NodeRestriction } from "@/components/auth/workspace-limits";

export type FlowNodeLock = NodeRestriction & { presentable?: boolean };

const FEATURE_KEYS: Record<string, string> = {
  "gesture.npc": "gestureNpc",
  "npc.advanced-triggers": "npcAdvancedTriggers",
  "flow.node-tier": "flowNodeTier",
};

export function useFlowNodeLock(): (nodeType: string) => FlowNodeLock | null {
  const t = useTranslations("FlowNodeLockPicker");
  const message = useTranslations("WorkspaceLimits");
  const limits = useWorkspaceLimits();
  const { state, values } = useWorkspacePolicy();
  return useCallback(
    (nodeType: string) => {
      const requires = flowNodeRequiredFeature(nodeType);
      if (!requires || (values && flowNodeAvailability(nodeType, values).available)) return null;
      const title = t(`features.${FEATURE_KEYS[requires.key]}` as "features.gestureNpc");
      const display = values && limits?.describeNode(requires, title);
      if (display) return { ...display, presentable: true };
      const unavailableKey = state === "pending" ? "pending" : "unavailable";
      const reason = values ? message("restricted", { title }) : message(unavailableKey);
      return { requires, title, reason };
    },
    [state, values, limits, t, message],
  );
}

export function lockedPickerFields(lock: FlowNodeLock | null): {
  disabled?: true;
  disabledReason?: string;
  restriction?: { action?: NonNullable<NodeRestriction["action"]> };
} {
  if (!lock) return {};
  return {
    disabled: true,
    disabledReason: lock.reason,
    restriction: { action: lock.action },
  };
}
