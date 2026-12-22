import { UnauthorizedException } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import type { LauncherInstance } from "engine/shared/launcher-instance.ts";

const SECRET_BYTES = 32;
const ROOT_BYTES = 32;
const PREFIX = "th1_";

function legacyToken(secret: Buffer) {
  return "theatron_enroll_" + secret.toString("base64url");
}

function linkCode(secret: Buffer, instance: LauncherInstance) {
  const payload = Buffer.concat([
    Buffer.from(instance.rootFingerprint, "hex"),
    secret,
    Buffer.from(instance.apiOrigin),
  ]);
  return PREFIX + payload.toString("base64url");
}

export function enrollmentCredentials(instance?: LauncherInstance) {
  const secret = randomBytes(SECRET_BYTES);
  const token = legacyToken(secret);
  if (!instance) return { token };
  return { token, linkCommand: "/theatron link " + linkCode(secret, instance) };
}

export function enrollmentToken(input: string, instance?: LauncherInstance) {
  if (!input.startsWith(PREFIX)) return input;
  const bytes = Buffer.from(input.slice(PREFIX.length), "base64url");
  const secret = bytes.subarray(ROOT_BYTES, ROOT_BYTES + SECRET_BYTES);
  if (!instance || secret.length !== SECRET_BYTES || input !== linkCode(secret, instance)) {
    throw new UnauthorizedException("Invalid enrollment code.");
  }
  return legacyToken(secret);
}
