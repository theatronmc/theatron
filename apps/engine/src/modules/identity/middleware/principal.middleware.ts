import { Injectable, type NestMiddleware } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { TokenService } from "engine/modules/identity/services/token.service.ts";
import { UserService } from "engine/modules/identity/services/user.service.ts";
import type { Principal } from "engine/modules/identity/types/auth.types.ts";

declare global {
  namespace Express {
    interface Request {
      principal?: Principal;
    }
  }
}

interface AccessClaims {
  sub?: string;
  email?: string;
  role?: string;
  type?: string;
}

@Injectable()
export class PrincipalMiddleware implements NestMiddleware {
  constructor(
    private readonly tokens: TokenService,
    private readonly users: UserService,
  ) {}

  async use(req: Request, _res: Response, next: NextFunction): Promise<void> {
    const cookie = (req.cookies as Record<string, string> | undefined)?.access_token;
    const header = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : undefined;
    const token = cookie ?? header;
    const claims = token ? await this.verifiedClaims(token) : undefined;
    if (claims?.type === "access" && claims.sub) {
      const user = await this.users.findById(claims.sub);
      if (user?.active) {
        req.principal = {
          userId: user.id,
          email: user.email,
          role: user.role,
        };
      }
    }
    next();
  }

  private async verifiedClaims(token: string): Promise<AccessClaims | undefined> {
    try {
      return await this.tokens.verify<AccessClaims>(token);
    } catch {
      return undefined;
    }
  }
}
