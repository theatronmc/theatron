import { ExtensionModule } from "engine/modules/extension";
import { S3Module } from "engine/modules/s3";
import { IdentityModule } from "engine/modules/identity";
import { TenancyModule } from "engine/modules/tenancy";
import { CoreModule } from "engine/modules/core";
import { GatewayModule } from "engine/modules/gateway";
import { AuthoringModule } from "engine/modules/authoring";
import { IntentModule } from "engine/modules/intent";
import { PermissionsModule } from "engine/modules/permissions";
import { ResourcePackModule } from "engine/modules/resource-pack";
import { StoreModule } from "engine/modules/store";
import { ModulePortsModule } from "engine/module-ports.module.ts";

// Register literal /current routes before any operator routes with a tenant ID.
/** @public */
export const workspaceModules = [
  S3Module,
  IdentityModule,
  TenancyModule,
  CoreModule,
  GatewayModule,
  AuthoringModule,
  ModulePortsModule,
  IntentModule,
  PermissionsModule,
  ExtensionModule,
  ResourcePackModule,
  StoreModule,
];
