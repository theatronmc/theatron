import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Post, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { StoreLinkCompletion, StoreLinkView, StoreUnlinkResult } from "@apeyron-engineering/store-contract";
import { storeLinkCompletionSchema } from "@apeyron-engineering/store-contract/schemas";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantAdminGuard } from "../../TENANCY_MODULE/guards/tenant-admin.guard.ts";
import { TenantGuard } from "../../TENANCY_MODULE/guards/tenant.guard.ts";
import { StoreLinkService } from "./store-link.service.ts";

/**
 * The link steps take no input besides the store's code: the return address and the instance are
 * the installation's own, so a field such as a return URL is refused rather than ignored.
 */
function noInput(body: unknown) {
  if (body !== undefined && (typeof body !== "object" || body === null || Object.keys(body).length)) {
    throw new BadRequestException({ code: "STORE_LINK_NO_INPUT", message: "This request takes no fields." });
  }
}

function completionOf(body: unknown): StoreLinkCompletion {
  const parsed = storeLinkCompletionSchema.safeParse(body);
  if (!parsed.success) {
    throw new BadRequestException({
      code: "STORE_LINK_COMPLETION_INVALID",
      message: "Expected the link's id and code only.",
    });
  }
  return parsed.data;
}

/**
 * The workspace's link to its store. Any member reads it; only an administrator links, finishes
 * or disconnects. Studio never receives the credential.
 */
@ApiTags("Store")
@Controller("api/tenants/store/link")
@UseGuards(TenantGuard)
export class StoreLinkController {
  constructor(
    private readonly links: StoreLinkService,
    private readonly ctx: TenantContextService,
  ) {}

  @Get()
  @ApiOperation({ summary: "The workspace's link to its store" })
  status(): Promise<StoreLinkView> {
    return this.links.view(this.ctx.requireTenantId());
  }

  @Post()
  @UseGuards(TenantAdminGuard)
  @ApiOperation({ summary: "Start linking the workspace to its store" })
  start(@Body() body: unknown): Promise<StoreLinkView> {
    noInput(body);
    return this.links.start(this.ctx.requireTenantId());
  }

  @Post("complete")
  @HttpCode(200)
  @UseGuards(TenantAdminGuard)
  @ApiOperation({ summary: "Finish the link with the code the store returned the browser with" })
  complete(@Body() body: unknown): Promise<StoreLinkView> {
    return this.links.complete(this.ctx.requireTenantId(), completionOf(body));
  }

  @Post("check")
  @HttpCode(200)
  @UseGuards(TenantAdminGuard)
  @ApiOperation({ summary: "Ask the store whether a pending link expired or was declined" })
  check(@Body() body: unknown): Promise<StoreLinkView> {
    noInput(body);
    return this.links.check(this.ctx.requireTenantId());
  }

  @Delete()
  @UseGuards(TenantAdminGuard)
  @ApiOperation({ summary: "Disconnect: revoke the credential at the store and forget it" })
  disconnect(): Promise<StoreUnlinkResult> {
    return this.links.disconnect(this.ctx.requireTenantId());
  }
}
