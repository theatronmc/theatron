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

function ignoreInvalidToken(): void {
  return undefined;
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
    if (token) {
      try {
        const p = await this.tokens.verify<{
          sub?: string;
          email?: string;
          role?: string;
          type?: string;
        }>(token);
        if (p.type === "access" && p.sub) {
          const user = await this.users.findById(p.sub);
          if (user?.active) {
            req.principal = {
              userId: user.id,
              email: user.email,
              role: user.role,
            };
          }
        }
      } catch {
        ignoreInvalidToken();
      }
    }
    next();
  }
}
