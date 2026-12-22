import { expect, test } from "bun:test";
import { withCommunity, owner } from "./community.ts";
import { TokenService } from "../src/IDENTITY_MODULE/services/token.service.ts";
import { UserRepository } from "../src/IDENTITY_MODULE/database/repositories/user.repository.ts";

test("only the first submission of each account link succeeds", () =>
  withCommunity(async (app) => {
    const url = await app.getUrl();
    const tokens = app.get(TokenService);
    const users = app.get(UserRepository);
    const account = await users.findByEmail(owner.email);
    if (!account) throw new Error("Missing owner");
    await users.update(account.id, { verified: false });
    const post = (path: string, body: object) =>
      fetch(url + "/auth/" + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }).then((response) => response.status);

    const verification = await tokens.signEmailVerification(account.id);
    const verify = () => post("verify-email", { token: verification });
    expect((await Promise.all([verify(), verify()])).sort()).toEqual([200, 400]);

    const token = await tokens.signPasswordReset(account.id, account.passwordChangedAt);
    const reset = () => post("reset-password", { token, newPassword: crypto.randomUUID() });
    expect((await Promise.all([reset(), reset()])).sort()).toEqual([200, 400]);
    expect(await verify()).toBe(400);
  }));
