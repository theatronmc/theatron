import { isEmail } from "class-validator";
import { DataSource } from "typeorm";
import { z } from "zod";
import { UserRepository } from "../IDENTITY_MODULE/database/repositories/user.repository.ts";
import { UserProvisioningService } from "../IDENTITY_MODULE/services/user-provisioning.service.ts";
import { hashPassword, MAX_PASSWORD_LENGTH } from "../IDENTITY_MODULE/security/password.util.ts";
import { TenantRepository } from "../TENANCY_MODULE/database/repositories/tenant.repository.ts";
import { assertCommunityHead, communityDatabase, migrateCommunity } from "./database.ts";
import { reportingOff } from "./reporting/environment.ts";
import { SettingsRepository } from "./reporting/settings.repository.ts";
import { InstallationRepository } from "./installation.repository.ts";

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

export async function recoverCommunityOwner(url: string, input: z.input<typeof credentials>): Promise<void> {
  const owner = credentials.parse(input);
  const db = await new DataSource(communityDatabase(url)).initialize();
  try {
    await assertCommunityHead(db);
    // Access tokens issued before shutdown have second-resolution timestamps.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await new InstallationRepository(db).recoverOwner(owner.email.toLowerCase(), await hashPassword(owner.password));
  } finally {
    await db.destroy();
  }
}

export async function initializeCommunity(url: string, input: z.input<typeof setup>): Promise<boolean> {
  const owner = setup.parse(input);
  await migrateCommunity(url);
  const db = await new DataSource(communityDatabase(url)).initialize();
  try {
    await assertCommunityHead(db);
    if (reportingOff(process.env)) await new SettingsRepository(db).setEnabled(false);
    const users = new UserProvisioningService(new UserRepository(db));
    const tenants = new TenantRepository(db);
    return await new InstallationRepository(db).initialize(async (tx) => {
      const account = await users.provisionVerified(owner, tx);
      await tenants.createWithOwner({ name: owner.workspace, slug: "workspace" }, account.id, tx);
    });
  } finally {
    await db.destroy();
  }
}
