import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { TenantAdminGuard } from "../../TENANCY_MODULE/guards/tenant-admin.guard.ts";
import { TenantGuard } from "../../TENANCY_MODULE/guards/tenant.guard.ts";
import {
  PublicationHistoryQueryDto,
  PublishServerDto,
} from "../dtos/runtime-publish.dto.ts";
import { RuntimePublishService } from "../services/runtime-publish.service.ts";
import { RuntimePublishReadService } from "../services/runtime-publish-read.service.ts";
import { PublicationReviewService } from "../services/publication-review.service.ts";

@Controller("api/tenants/servers")
@UseGuards(TenantGuard)
export class RuntimePublishController {
  constructor(
    private readonly publish: RuntimePublishService,
    private readonly reads: RuntimePublishReadService,
    private readonly reviews: PublicationReviewService,
  ) {}

  @Get(":serverId/publish")
  current(@Param("serverId", ParseUUIDPipe) serverId: string) {
    return this.reads.current(serverId);
  }

  @Get(":serverId/publish/history")
  history(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Query() query: PublicationHistoryQueryDto,
  ) {
    return this.reads.history(serverId, query);
  }

  @Get(":serverId/publication-review")
  review(@Param("serverId", ParseUUIDPipe) serverId: string) {
    return this.reviews.preview(serverId);
  }

  @Post(":serverId/publish")
  @UseGuards(TenantAdminGuard)
  @HttpCode(202)
  publishServer(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Body() dto: PublishServerDto,
  ) {
    return this.publish.publish(serverId, dto);
  }

  @Post(":serverId/publish/:publicationId/retry")
  @UseGuards(TenantAdminGuard)
  @HttpCode(202)
  retry(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Param("publicationId", ParseUUIDPipe) publicationId: string,
  ) {
    return this.publish.retry(serverId, publicationId);
  }

  @Post(":serverId/publish/reconcile")
  @UseGuards(TenantAdminGuard)
  @HttpCode(202)
  reconcile(@Param("serverId", ParseUUIDPipe) serverId: string) {
    return this.publish.reconcile(serverId);
  }
}
