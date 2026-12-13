import { CaptchaGuard } from "./guards/captcha.guard.ts";
import {
  Global,
  Module,
} from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ConfigModule } from "@nestjs/config";
import { PassportModule } from "@nestjs/passport";
import { TypeOrmModule } from "@nestjs/typeorm";
import { buildJwtModule } from "./services/jwt-key.provider.ts";
import { User } from "./database/entities/user.entity.ts";
import { RefreshToken } from "./database/entities/refresh-token.entity.ts";
import { UserRepository } from "./database/repositories/user.repository.ts";
import { RefreshTokenRepository } from "./database/repositories/refresh-token.repository.ts";
import { UserProvisioningService } from "./services/user-provisioning.service.ts";
import { UserService } from "./services/user.service.ts";
import { RefreshTokenService } from "./services/refresh-token.service.ts";
import { TokenService } from "./services/token.service.ts";
import { AuthCookieService } from "./services/auth-cookie.service.ts";
import { AuthService } from "./services/auth.service.ts";
import { AccountService } from "./services/account.service.ts";
import { SessionHygieneCron } from "./cron/session-hygiene.cron.ts";
import { JwtStrategy } from "./strategies/jwt.strategy.ts";
import { JwtAuthGuard } from "./guards/auth.guard.ts";
import { RolesGuard } from "./guards/roles.guard.ts";
import { AuthController } from "./controllers/auth.controller.ts";

/**
 * Requires a database (User entity) — an engine with Identity needs DATABASE_URI set
 * and the CreateIdentity migration applied. RS256 JWT (see jwt-key.provider); run
 * `bun run keys:generate` to provision keys. @Global so guards/services are injectable
 * across the engine.
 *
 * Registers JwtAuthGuard + RolesGuard as APP_GUARD, so authentication is the DEFAULT
 * for every route in the engine and a route must opt out explicitly with `@Public()`.
 * A controller you forget to guard is closed, not open.
 */
@Global()
@Module({
  imports: [
    ConfigModule,
    PassportModule,
    buildJwtModule(),
    TypeOrmModule.forFeature([
      User,
      RefreshToken,
    ]),
  ],
  controllers: [AuthController],
  providers: [
    UserProvisioningService,
    UserRepository,
    UserService,
    RefreshTokenRepository,
    RefreshTokenService,
    TokenService,
    AuthCookieService,
    AuthService,
    CaptchaGuard,
    AccountService,
    JwtStrategy,
    JwtAuthGuard,
    RolesGuard,
    SessionHygieneCron,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  exports: [AuthService, UserRepository, AuthCookieService, UserService, UserProvisioningService, TokenService, RefreshTokenService, JwtAuthGuard, RolesGuard],
})
export class IdentityModule {}
