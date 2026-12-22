export abstract class SupportAccess {
  abstract assertActive(tenantId: string): Promise<void>;
}
