import { Injectable, type NestMiddleware } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { TokenService } from "../services/token.service.ts";
import { UserService } from "../services/user.service.ts";
import type { Principal } from "../types/auth.types.ts";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      principal?: Principal;
    }
  }
}

/**
 * Decodes the access token (if present) and attaches `req.principal` for downstream
 * consumers (e.g. the Tenancy middleware). Never rejects — missing/invalid token just
 * means an anonymous request.
 *
 * `req.principal` is an AUTHORIZATION input (the Tenancy ALS context is built from it),
 * so the token TYPE is checked here as strictly as in JwtStrategy: without it, any
 * signed token — including the password-reset token mailed in a link — could be replayed
 * as `Authorization: Bearer …` and become an authenticated principal.
 */
@Injectable()
export class PrincipalMiddleware implements NestMiddleware {
  constructor(
    private readonly tokens: TokenService,
    private readonly users: UserService,
  ) {}

  async use(req: Request, _res: Response, next: NextFunction): Promise<void> {
    const cookie = (req.cookies as Record<string, string> | undefined)
      ?.access_token;
    const header = req.headers.authorization?.startsWith("Bearer ")
      ? req.headers.authorization.slice(7)
      : undefined;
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
        // anonymous
      }
    }
    next();
  }
}
