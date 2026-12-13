"use client";

import { createContext, useContext, type ComponentType } from "react";
import type { FlowNodeFeatureRequirement } from "@apeyron-engineering/shared-types";

export interface NodeRestriction {
  requires: FlowNodeFeatureRequirement;
  title: string;
  action?: { href: string; color: string | null };
  reason: string;
}

interface WorkspaceLimits {
  ServerLimit: ComponentType<{ index: number }>;
  NodeLimit: ComponentType<NodeRestriction>;
  describeNode(requirement: FlowNodeFeatureRequirement, title: string): NodeRestriction | null;
}

export const WorkspaceLimitsContext = createContext<WorkspaceLimits | null>(null);
export const useWorkspaceLimits = () => useContext(WorkspaceLimitsContext);
