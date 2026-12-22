import { SetMetadata } from "@nestjs/common";
import type { Role } from "engine/modules/identity/database/enums/role.enum.ts";

export const ROLES_KEY = "roles";

/** @public */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
