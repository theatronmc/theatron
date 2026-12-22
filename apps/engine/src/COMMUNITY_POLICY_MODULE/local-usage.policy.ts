import { ConflictException } from "@nestjs/common";
import type { WorkspaceValues } from "@apeyron-engineering/shared-types";
import type { CountedFeature, UsagePolicy } from "../TENANCY_MODULE/limits/tenant-limits.port.ts";
import { localValues } from "./local-settings.ts";

export class LocalUsagePolicy implements UsagePolicy {
  readonly source = "local";
  private readonly values: WorkspaceValues;

  constructor(env: Record<string, string | undefined>) {
    this.values = localValues(env);
  }

  async gatedValues(): Promise<WorkspaceValues> {
    return this.values;
  }

  async workspaceValues(): Promise<WorkspaceValues> {
    return this.values;
  }

  async assertBelow(feature: CountedFeature, current: number): Promise<void> {
    const limit = this.values[feature];
    if (limit !== null && current >= limit) {
      throw new ConflictException({
        code: "workspace-limit",
        message: "Workspace capacity reached.",
        feature,
        limit,
        current,
      });
    }
  }
}
