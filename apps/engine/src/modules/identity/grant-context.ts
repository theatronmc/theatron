import type { Request } from "express";
import type { GrantContext } from "./services/refresh-token.service.ts";

export function grant(req: Request): GrantContext {
  return { ip: req.ip ?? null, userAgent: req.headers["user-agent"] ?? null };
}
