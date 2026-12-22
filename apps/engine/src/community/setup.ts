import "reflect-metadata";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { initializeCommunity, recoverCommunityOwner } from "./initialize.ts";

const settings = z.object({
  THEATRON_PROFILE: z.literal("community").optional(),
  COMMUNITY_DATABASE_URI: z
    .string()
    .url()
    .regex(/^postgres(ql)?:\/\//),
  COMMUNITY_OWNER_EMAIL: z.string(),
  COMMUNITY_OWNER_PASSWORD_FILE: z.string().min(1),
});

try {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== "--recover-owner")) throw new Error("Unknown setup mode");
  const env = settings.parse(process.env);
  const password = await readFile(env.COMMUNITY_OWNER_PASSWORD_FILE, "utf8");
  const owner = {
    email: env.COMMUNITY_OWNER_EMAIL,
    password: password.replace(/\r?\n$/, ""),
  };
  if (args[0] === "--recover-owner") {
    await recoverCommunityOwner(env.COMMUNITY_DATABASE_URI, owner);
    console.log("Owner password reset. Sign in again.");
  } else {
    const created = await initializeCommunity(env.COMMUNITY_DATABASE_URI, {
      ...owner,
      name: z.string().parse(process.env.COMMUNITY_OWNER_NAME),
      workspace: z.string().parse(process.env.COMMUNITY_WORKSPACE),
    });
    console.log(created ? "Workspace created." : "Installation already initialized. No accounts changed.");
  }
} catch {
  console.error("Setup failed. Check the owner settings, password file and Community database.");
  process.exitCode = 1;
}
