import { BadRequestException, Injectable, UnauthorizedException } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import type { AuthorizeDesktop, ExchangeDesktop } from "./desktop.dto.ts";

interface Approval {
  userId: string;
  parentHash: string;
  expiresAt: number;
}

function grantKey(code: string, challenge: string, redirect: string) {
  return createHash("sha256").update([code, challenge, redirect].join("\0")).digest("hex");
}

@Injectable()
export class DesktopGrants {
  private readonly pending = new Map<string, Approval>();

  approve(userId: string, browserToken: string, input: AuthorizeDesktop) {
    if (!URL.canParse(input.redirectUri)) throw new BadRequestException("Invalid callback port");
    const callback = new URL(input.redirectUri);
    const code = randomBytes(32).toString("base64url");
    const key = grantKey(code, input.codeChallenge, input.redirectUri);
    this.pending.set(key, {
      userId,
      parentHash: createHash("sha256").update(browserToken).digest("hex"),
      expiresAt: Date.now() + 60_000,
    });
    setTimeout(() => this.pending.delete(key), 60_000).unref();
    callback.searchParams.set("code", code);
    callback.searchParams.set("state", input.state);
    return { callbackUrl: callback.href };
  }

  consume(input: ExchangeDesktop) {
    const challenge = createHash("sha256").update(input.codeVerifier).digest("base64url");
    const key = grantKey(input.code, challenge, input.redirectUri);
    const grant = this.pending.get(key);
    this.pending.delete(key);
    if (!grant || grant.expiresAt <= Date.now()) throw new UnauthorizedException("Invalid desktop grant");
    return grant;
  }
}
