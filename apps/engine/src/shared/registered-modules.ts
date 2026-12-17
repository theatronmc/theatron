import { ExtensionModule } from "../EXTENSION_MODULE/extension.module.ts";
import { S3Module } from "../S3_MODULE/s3.module.ts";
import { IdentityModule } from "../IDENTITY_MODULE/identity.module.ts";
import { TenancyModule } from "../TENANCY_MODULE/tenancy.module.ts";
import { CoreModule } from "../CORE_MODULE/core.module.ts";
import { GatewayModule } from "../GATEWAY_MODULE/gateway.module.ts";
import { AuthoringModule } from "../AUTHORING_MODULE/authoring.module.ts";
import { IntentModule } from "../INTENT_MODULE/intent.module.ts";
import { PermissionsModule } from "../PERMISSIONS_MODULE/permissions.module.ts";
import { ResourcePackModule } from "../RESOURCE_PACK_MODULE/resource-pack.module.ts";
import { StoreModule } from "../STORE_MODULE/store.module.ts";

// Register literal /current routes before any operator routes with a tenant ID.
export const workspaceModules = [
  S3Module,
  IdentityModule,
  TenancyModule,
  CoreModule,
  GatewayModule,
  AuthoringModule,
  IntentModule,
  PermissionsModule,
  ExtensionModule,
  ResourcePackModule,
  StoreModule,
];
