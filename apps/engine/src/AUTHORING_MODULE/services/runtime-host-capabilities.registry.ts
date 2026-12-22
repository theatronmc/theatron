import { Injectable } from "@nestjs/common";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";

type Reader = (serverId: string) => Promise<readonly string[] | null>;

/** One runtime-session authority; publication does not import the gateway implementation. */
@Injectable()
export class RuntimeHostCapabilitiesRegistry {
  private reader: Reader | null = null;
  constructor(private readonly context: TenantContextService) {}

  register(reader: Reader): () => void {
    if (this.reader) throw new Error("Runtime session capability authority already registered");
    this.reader = reader;
    return () => {
      if (this.reader === reader) this.reader = null;
    };
  }

  async current(serverId: string): Promise<ReadonlySet<string> | null> {
    this.context.requireTenantId();
    const reader = this.reader;
    if (!reader) return null;
    const capabilities = await reader(serverId);
    return this.reader === reader && capabilities !== null ? new Set(capabilities) : null;
  }
}
