import type { ActivationOverview, FleetOverview } from "@apeyron-engineering/shared-types";

export type ReportingPreset = "today" | "7d" | "30d" | "custom";
export type ReportingGranularity = "day" | "week";

export interface ReportingWindow {
  preset: ReportingPreset;
  from: string;
  to: string;
  start: Date;
  endExclusive: Date;
  previousStart: Date;
  granularity: ReportingGranularity;
}

export interface CountComparison {
  current: number;
  previous: number;
  percentage: number | null;
}

export interface GrowthBucket {
  bucket: string;
  tenants: number;
  servers: number;
}

export interface SharedOverview {
  tenants: { active: number; suspended: number; total: number; newInWindow: number };
  servers: { active: number; deactivated: number; total: number; newInWindow: number };
  comparisons: { tenants: CountComparison; servers: CountComparison };
  growth: GrowthBucket[];
  cohort: {
    tenants: number;
    withServer: number;
    linked: number;
    withServerRate: number | null;
    linkedRate: number | null;
  };
  fleet: FleetOverview;
  activation: ActivationOverview;
}
