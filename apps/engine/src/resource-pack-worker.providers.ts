import { resourcePackLedgerProviders } from "engine/modules/authoring/resource-pack-ledger.providers.ts";
import { TenantContextService } from "engine/modules/tenancy/context/tenant-context.service.ts";
import { workerProviders } from "engine/modules/resource-pack/worker.providers.ts";

export const resourcePackWorkerProviders = [TenantContextService, ...resourcePackLedgerProviders, ...workerProviders];
