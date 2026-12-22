export const TENANT_CREATED = "tenancy.tenant.created";

export interface TenantCreatedEvent {
  tenantId: string;
  ownerUserId: string;
  referralCode: string | null;
}
