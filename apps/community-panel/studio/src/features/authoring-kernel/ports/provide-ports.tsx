"use client";

import type { ComponentType, ReactNode } from "react";
import {
  NpcOrientationPreviewProvider,
  type NpcOrientationPreviewProps,
  NpcPointMovementControlsProvider,
  type NpcPointMovementControlsProps,
} from "./npc-controls";
import { PointPickerProvider, type PointPickerProps } from "./point-picker";
import { RegionModuleConfigProvider, type RegionModuleConfigProps } from "./region-module-config";

export interface PortImplementations {
  pointPicker: ComponentType<PointPickerProps>;
  regionModuleConfig: ComponentType<RegionModuleConfigProps>;
  npcOrientationPreview: ComponentType<NpcOrientationPreviewProps>;
  npcPointMovementControls: ComponentType<NpcPointMovementControlsProps>;
}

export function providePorts(ports: PortImplementations) {
  return function PortsProvider({ children }: { children: ReactNode }) {
    return (
      <PointPickerProvider value={ports.pointPicker}>
        <RegionModuleConfigProvider value={ports.regionModuleConfig}>
          <NpcOrientationPreviewProvider value={ports.npcOrientationPreview}>
            <NpcPointMovementControlsProvider value={ports.npcPointMovementControls}>
              {children}
            </NpcPointMovementControlsProvider>
          </NpcOrientationPreviewProvider>
        </RegionModuleConfigProvider>
      </PointPickerProvider>
    );
  };
}
