"use client";

import type { ModuleDescriptor } from "@apeyron-engineering/shared-types";
import type { ComboboxItem } from "@/components/ui/combobox";
import type { PopulationRegion } from "@/features/authoring-kernel/world-model/population-page";
import { createPort } from "./create-port";

export interface RegionModuleConfigProps {
  descriptor: ModuleDescriptor;
  moduleId: string;
  region?: PopulationRegion;
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
  roleOptions?: ComboboxItem[];
}

export const { Provider: RegionModuleConfigProvider, usePort: useRegionModuleConfig } =
  createPort<RegionModuleConfigProps>("useRegionModuleConfig");
