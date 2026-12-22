import type { FleetAttention } from "@apeyron-engineering/shared-types";
import type { ReportingWindow, SharedOverview } from "engine/modules/core/platform-overview/platform-overview.types.ts";

export abstract class PlatformOverview {
  abstract shared(window: ReportingWindow): Promise<SharedOverview>;
  abstract attention(): Promise<FleetAttention>;
}
