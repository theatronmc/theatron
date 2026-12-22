import { expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { owner, withCommunity } from "./community.ts";
import { present } from "engine/shared/present.ts";

const secret = () => randomBytes(32).toString("base64url");
const origin = "https://panel.example.test";
const redirectUri = "http://127.0.0.1:53421/oauth/callback";

test("desktop grants require the approving browser, exact callback and single-use verifier", () =>
  withCommunity(async (app) => {
    const url = await app.getUrl();
    const post = (path: string, body: object, headers: Record<string, string> = {}) =>
      fetch(url + "/auth/" + path, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
    const login = await post("login", owner, { origin });
    expect(login.ok).toBe(true);
    const cookie = login.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    const codeVerifier = secret();
    const me = await fetch(url + "/auth/me", { headers: { cookie } });
    const approval = {
      expectedUserId: (await me.json()).sub,
      redirectUri,
      state: secret(),
      codeChallenge: createHash("sha256").update(codeVerifier).digest("base64url"),
    };
    const authorize = (uri = redirectUri, headers = { origin, cookie }) =>
      post("oauth/desktop/authorize", { ...approval, redirectUri: uri }, headers);
    expect((await authorize(redirectUri, { origin, cookie: "" })).status).toBe(401);
    expect((await authorize(redirectUri, { origin: "https://other.example.test", cookie })).status).toBe(403);
    const stale = { ...approval, expectedUserId: crypto.randomUUID() };
    expect((await post("oauth/desktop/authorize", stale, { origin, cookie })).status).toBe(403);
    for (const uri of [
      "https://example.test/oauth/callback",
      redirectUri + "?next=1",
      redirectUri.replace("53421", "65536"),
    ]) {
      expect((await authorize(uri)).status).toBe(400);
    }

    async function approved() {
      const response = await authorize();
      expect(response.status).toBe(201);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const callback = new URL((await response.json()).callbackUrl);
      expect(callback.origin + callback.pathname).toBe(redirectUri);
      expect(callback.searchParams.get("state")).toBe(approval.state);
      return { redirectUri, codeVerifier, code: callback.searchParams.get("code") };
    }

    const exchange = (body: object) => post("oauth/desktop/exchange", body);
    const input = await approved();
    expect((await exchange({ ...input, codeVerifier: secret() })).status).toBe(401);
    expect((await exchange({ ...input, redirectUri: redirectUri.replace("53421", "53422") })).status).toBe(401);
    const responses = await Promise.all([exchange(input), exchange(input)]);
    expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([201, 401]);
    const success = present(
      responses.find((r) => r.ok),
      "successful response",
    );
    expect(success.headers.getSetCookie()).toEqual([]);
    expect(success.headers.get("cache-control")).toBe("no-store");
    const { refreshToken } = await success.json();
    const pending = await approved();
    expect((await post("logout", {}, { origin, cookie })).status).toBe(204);
    expect((await exchange(pending)).status).toBe(401);
    expect((await post("refresh", { refreshToken })).status).toBe(200);
  }));
