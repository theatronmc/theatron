import { isEmail } from "class-validator";
import { z } from "zod";
import { hashPassword, MAX_PASSWORD_LENGTH, userProvisioningOn } from "engine/modules/identity";
import { tenantProvisionerOn } from "engine/modules/tenancy";
import { assertCommunityHead, migrateCommunity, openCommunityDatabase } from "./database.ts";
import { reportingOff } from "./reporting/environment.ts";
import { installationOn, reportingSettingsOn } from "./standalone.ts";

const credentials = z.object({
  email: z
    .string()
    .trim()
    .refine((value) => isEmail(value)),
  password: z
    .string()
    .min(12)
    .refine(
      (value) =>
        !/[\r\n\0]/.test(value) && value.trim().length >= 12 && Buffer.byteLength(value) <= MAX_PASSWORD_LENGTH,
    ),
});

const setup = credentials.extend({
  name: z.string().trim().min(1).max(100),
  workspace: z.string().trim().min(2).max(80),
});

function waitForTokenSecondBoundary(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 1000));
}

export async function recoverCommunityOwner(url: string, input: z.input<typeof credentials>): Promise<void> {
  const owner = credentials.parse(input);
  const db = await openCommunityDatabase(url);
  try {
    await assertCommunityHead(db);
    await waitForTokenSecondBoundary();
    await installationOn(db).recoverOwner(owner.email.toLowerCase(), await hashPassword(owner.password));
  } finally {
    await db.destroy();
  }
}

export async function initializeCommunity(url: string, input: z.input<typeof setup>): Promise<boolean> {
  const owner = setup.parse(input);
  await migrateCommunity(url);
  const db = await openCommunityDatabase(url);
  try {
    await assertCommunityHead(db);
    if (reportingOff()) await reportingSettingsOn(db).setEnabled(false);
    const users = userProvisioningOn(db);
    const tenants = tenantProvisionerOn(db);
    return await installationOn(db).initialize(async (tx) => {
      const account = await users.provisionVerified(owner, tx);
      await tenants.createWithOwner({ name: owner.workspace, slug: "workspace" }, account.id, tx);
    });
  } finally {
    await db.destroy();
  }
}
