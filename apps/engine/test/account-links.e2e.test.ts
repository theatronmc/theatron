import { expect, test } from "bun:test";
import { withCommunity, owner } from "./community.ts";
import { DataSource } from "typeorm";
import { TokenService, User, UserService } from "engine/modules/identity";

test("only the first submission of each account link succeeds", () =>
  withCommunity(async (app) => {
    const url = await app.getUrl();
    const tokens = app.get(TokenService);
    const account = await app.get(UserService).findByEmail(owner.email);
    if (!account) throw new Error("Missing owner");
    await app.get(DataSource).getRepository(User).update(account.id, { verified: false });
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
