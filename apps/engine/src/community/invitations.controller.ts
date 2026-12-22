import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { Public } from "../IDENTITY_MODULE/decorators/public.decorator.ts";
import { ResetPasswordDto } from "../IDENTITY_MODULE/dtos/reset-password.dto.ts";
import { hashPassword, MAX_PASSWORD_LENGTH } from "../IDENTITY_MODULE/security/password.util.ts";
import { TenantContextService } from "../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantRole } from "../TENANCY_MODULE/database/enums/tenant-role.enum.ts";
import { TenantAdminGuard } from "../TENANCY_MODULE/guards/tenant-admin.guard.ts";
import { InvitationsRepository, type Invitation } from "./invitations.repository.ts";

@Controller("community/invitations")
export class InvitationsController {
  constructor(
    private readonly invitations: InvitationsRepository,
    private readonly ctx: TenantContextService,
    private readonly tokens: JwtService,
  ) {}

  @Public()
  @Post("accept")
  @HttpCode(204)
  async accept(@Body() body: ResetPasswordDto) {
    let payload: Invitation & { type: string };
    try {
      payload = await this.tokens.verifyAsync(body.token);
    } catch {
      throw new BadRequestException("Invalid invitation");
    }
    if (payload.type !== "community-invitation") throw new BadRequestException("Invalid invitation");
    if (Buffer.byteLength(body.newPassword) > MAX_PASSWORD_LENGTH) throw new BadRequestException("Password too long");
    await this.invitations.accept(payload, await hashPassword(body.newPassword));
  }

  @UseGuards(TenantAdminGuard)
  @Post(":userId")
  @Header("Cache-Control", "no-store")
  async issue(@Param("userId", ParseUUIDPipe) userId: string) {
    if (this.ctx.getTenantRole() !== TenantRole.OWNER) throw new ForbiddenException();
    const invite = await this.invitations.pending(this.ctx.requireTenantId(), userId);
    const token = await this.tokens.signAsync({ ...invite, type: "community-invitation" }, { expiresIn: "30m" });
    return { token };
  }
}
