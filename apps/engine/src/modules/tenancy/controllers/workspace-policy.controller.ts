import { createHash } from "node:crypto";
import { Controller, Get, Inject, Param, ParseUUIDPipe, UseGuards } from "@nestjs/common";
import type { WorkspacePolicy } from "@apeyron-engineering/shared-types";
import { TenantContextService } from "engine/modules/tenancy/context/tenant-context.service.ts";
import { TenantGuard } from "engine/modules/tenancy/guards/tenant.guard.ts";
import { USAGE_POLICY, type UsagePolicy } from "engine/modules/tenancy/limits/tenant-limits.port.ts";

@Controller("api/tenants/workspaces")
@UseGuards(TenantGuard)
export class WorkspacePolicyController {
  constructor(
    private readonly ctx: TenantContextService,
    @Inject(USAGE_POLICY) private readonly policy: UsagePolicy,
  ) {}

  @Get(":workspaceId/policy")
  async read(@Param("workspaceId", ParseUUIDPipe) workspaceId: string): Promise<WorkspacePolicy> {
    this.ctx.assertOwnershipOrPlatform(workspaceId);
    const values = await this.policy.workspaceValues();
    const source = this.policy.source;
    const revision = createHash("sha256").update(JSON.stringify({ source, values })).digest("hex");
    return { workspaceId, source, values, revision };
  }
}
