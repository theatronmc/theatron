import { expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { ownerSession, withCommunity } from "./community.ts";

test("Launcher and manual enrollment share one grant and the same retry identity", () =>
  withCommunity(async (app) => {
    const { url, headers } = await ownerSession(app);
    const post = (path: string, body: object, extra: Record<string, string> = {}) =>
      fetch(url + path, {
        method: "POST",
        headers: { "content-type": "application/json", ...extra },
        body: JSON.stringify(body),
      });
    const keys = {
      proofPublicKeyPem: generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }),
      wrappingPublicKeyPem: generateKeyPairSync("rsa", { modulusLength: 3072 }).publicKey.export({
        type: "spki",
        format: "pem",
      }),
    };

    for (const first of ["launcher", "manual"]) {
      const server = await post("/api/tenants/servers", { name: first }, headers);
      expect(server.status).toBe(201);
      const { id } = await server.json();
      const path = "/api/tenants/servers/" + id + "/installation-enrollment-token";
      const issued = await post(path, {}, headers);
      expect(issued.status).toBe(201);
      const { token, linkCommand } = await issued.json();
      expect(linkCommand.startsWith("/theatron link th1_")).toBe(true);
      const code = linkCommand.slice("/theatron link ".length);
      const bytes = Buffer.from(code.slice(4), "base64url");
      const discovery = await (await fetch(url + "/.well-known/theatron-instance")).json();
      expect(bytes.subarray(0, 32).toString("hex")).toBe(discovery.trust.rootFingerprint);
      expect(bytes.subarray(64).toString()).toBe(discovery.apiOrigin);
      const requestId = crypto.randomUUID();
      const enroll = (enrollmentToken: string, enrollmentRequestId = requestId) =>
        post("/api/mc/installations/enroll", { ...keys, enrollmentRequestId, enrollmentToken });
      if (first === "launcher") {
        for (const offset of [0, 64]) {
          const changed = Buffer.from(bytes);
          changed[offset] = (changed[offset] ?? 0) ^ 1;
          expect((await enroll("th1_" + changed.toString("base64url"))).status).toBe(401);
        }
        expect((await enroll(code + "=")).status).toBe(401);
      }
      const [primary, alternate] = first === "launcher" ? [code, token] : [token, code];
      const accepted = await enroll(primary);
      expect(accepted.status).toBe(201);
      const retry = await enroll(alternate);
      expect(retry.status).toBe(201);
      expect((await retry.json()).installationId).toBe((await accepted.json()).installationId);
      expect((await enroll(alternate, crypto.randomUUID())).status).toBe(401);
    }
  }));
