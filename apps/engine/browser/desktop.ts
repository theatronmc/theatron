import { strict as assert } from "node:assert";
import { createHash, randomBytes } from "node:crypto";
import { chromium } from "playwright";
import { owner, withCommunity } from "repo/apps/engine/test/community.ts";

const panel = "http://127.0.0.1:36791";
const api = "http://127.0.0.1:36790";

await withCommunity(
  async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ locale: "en" });
    page.setDefaultTimeout(10_000);
    const state = randomBytes(32).toString("base64url");
    const codeVerifier = randomBytes(32).toString("base64url");
    const callbacks: URL[] = [];
    const listener = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const callback = new URL(request.url);
        callbacks.push(callback);
        const outcome = callback.searchParams.has("code") ? "signed-in" : "failed";
        return Response.redirect(panel + "/login?launcher=" + outcome);
      },
    });
    const redirectUri = listener.url.origin + "/oauth/callback";
    const query = new URLSearchParams({
      desktop_redirect_uri: redirectUri,
      desktop_code_challenge: createHash("sha256").update(codeVerifier).digest("base64url"),
      desktop_state: state,
    });
    const start = () => page.goto(panel + "/login?" + query);
    try {
      await start();
      await page.locator("input[name=email]").fill(owner.email);
      await page.locator("input[name=password]").fill(owner.password);
      await page.locator('button[type="submit"]').click();
      await page.getByText(owner.email, { exact: false }).waitFor();
      assert.equal(callbacks.length, 0);
      await page.getByRole("button", { name: "Allow access" }).click();
      await page.getByText(/Approval sent/).waitFor();
      const approved = new URL(page.url());
      assert.equal(approved.searchParams.get("launcher"), "signed-in");
      assert.equal(callbacks.at(-1)?.searchParams.get("state"), state);
      const exchange = await fetch(api + "/auth/oauth/desktop/exchange", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ redirectUri, codeVerifier, code: callbacks.at(-1)?.searchParams.get("code") }),
      });
      assert.equal(exchange.status, 201);
      await start();
      await page.getByRole("button", { name: "Cancel" }).click();
      await page.getByText(/Sign-in was not completed/).waitFor();
      assert.equal(callbacks.at(-1)?.searchParams.get("error"), "access_denied");
      assert.equal(callbacks.at(-1)?.searchParams.has("code"), false);
      query.set("desktop_redirect_uri", "https://example.test/oauth/callback");
      await start();
      await page.getByText(/Sign-in was not completed/).waitFor();
      assert.equal(await page.getByRole("button", { name: "Allow access" }).count(), 0);
      console.log("Desktop sign-in, cancellation and callback rejection passed");
    } finally {
      await listener.stop(true);
      await browser.close();
    }
  },
  { panel, api, port: 36790 },
);
