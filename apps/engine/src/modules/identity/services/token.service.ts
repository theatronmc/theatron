import { Injectable } from "@nestjs/common";
import { JwtService, type JwtSignOptions } from "@nestjs/jwt";
import { ConfigService } from "@nestjs/config";
import type { JwtPayload } from "engine/modules/identity/types/auth.types.ts";

type Ttl = JwtSignOptions["expiresIn"];

@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  private ttl(key: string, fallback: string): Ttl {
    return (this.config.get<string>(`auth.${key}`) || fallback) as Ttl;
  }

  signAccess(payload: JwtPayload): Promise<string> {
    return this.jwt.signAsync({ ...payload, type: "access" }, { expiresIn: this.ttl("accessTtl", "15m") });
  }

  signPasswordReset(userId: string, passwordChangedAt: Date): Promise<string> {
    return this.jwt.signAsync(
      { sub: userId, type: "password-reset", pwdAt: passwordChangedAt.getTime() },
      { expiresIn: this.ttl("resetTtl", "30m") },
    );
  }

  signEmailVerification(userId: string): Promise<string> {
    return this.jwt.signAsync({ sub: userId, type: "email-verify" }, { expiresIn: this.ttl("verifyTtl", "24h") });
  }

  verify<T extends object = JwtPayload>(token: string): Promise<T> {
    return this.jwt.verifyAsync<T>(token);
  }
}
