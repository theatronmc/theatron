import { describe, expect, test } from "bun:test";
import type { Request } from "express";
import { PrincipalMiddleware } from "engine/modules/identity/middleware/principal.middleware.ts";
import type { TokenService } from "engine/modules/identity/services/token.service.ts";
import type { UserService } from "engine/modules/identity/services/user.service.ts";

const USER = { id: "u1", email: "a@example.test", role: "user", active: true };

function run(options: { verify: () => Promise<object>; findById?: () => Promise<unknown> }) {
  const tokens = { verify: options.verify } as unknown as TokenService;
  const users = { findById: options.findById ?? (() => Promise.resolve(USER)) } as unknown as UserService;
  const req = { headers: { authorization: "Bearer token" } } as unknown as Request;
  let nexted = false;
  const result = new PrincipalMiddleware(tokens, users)
    .use(req, {} as never, () => {
      nexted = true;
    })
    .then(() => ({ req, nexted }));
  return result;
}

describe("PrincipalMiddleware", () => {
  test("sets the principal for a valid access token", async () => {
    const { req, nexted } = await run({ verify: () => Promise.resolve({ type: "access", sub: "u1" }) });
    expect(req.principal).toEqual({ userId: "u1", email: USER.email, role: USER.role });
    expect(nexted).toBe(true);
  });

  test("goes anonymous when the token does not verify", async () => {
    const { req, nexted } = await run({ verify: () => Promise.reject(new Error("jwt expired")) });
    expect(req.principal).toBeUndefined();
    expect(nexted).toBe(true);
  });

  test("goes anonymous for a token that is not an access token", async () => {
    const { req } = await run({ verify: () => Promise.resolve({ type: "password-reset", sub: "u1" }) });
    expect(req.principal).toBeUndefined();
  });

  test("does not swallow a failed user lookup", async () => {
    const failure = new Error("connection lost");
    const pending = run({
      verify: () => Promise.resolve({ type: "access", sub: "u1" }),
      findById: () => Promise.reject(failure),
    });
    await expect(pending).rejects.toBe(failure);
  });
});
