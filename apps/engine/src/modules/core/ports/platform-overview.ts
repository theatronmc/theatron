import type { FleetAttention } from "@apeyron-engineering/shared-types";
import type { ReportingWindow, SharedOverview } from "engine/modules/core/platform-overview/platform-overview.types.ts";

/** Fleet-wide figures for the platform operator, read across every workspace. */
export abstract class PlatformOverview {
  /** Totals, growth, adoption and activation over `window`, against the window before it. */
  abstract shared(window: ReportingWindow): Promise<SharedOverview>;
  /** The workspaces and servers that need a look. */
  abstract attention(): Promise<FleetAttention>;
}
