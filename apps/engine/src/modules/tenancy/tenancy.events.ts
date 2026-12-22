/**
 * A tenant was created, with its first OWNER (Sprint 190.3). Emitted by `TenantService.create` —
 * the one door every tenant creation goes through (the platform route, registration, OAuth
 * sign-up) — and awaited (`emitAsync`). A listener must never fail the creation: `TenantService`
 * catches whatever escapes and logs it.
 *
 * `referralCode` is the code the creator arrived with (ADR-0144 §6), untrusted and unvalidated;
 * REWARDS decides whether it attributes anything.
 */
export const TENANT_CREATED = "tenancy.tenant.created";

export interface TenantCreatedEvent {
  tenantId: string;
  ownerUserId: string;
  referralCode: string | null;
}
