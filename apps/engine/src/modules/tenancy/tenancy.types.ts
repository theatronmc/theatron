import type { TenantRole } from "./database/enums/tenant-role.enum.ts";

export interface TenantSummary {
  id: string;
  name: string;
  slug: string;
  /**
   * The CALLER's role inside this tenant, from their membership row — `null` when they
   * hold none. A platform operator listing the directory is exactly that case: they
   * administer every tenant and belong to none.
   */
  role: TenantRole | null;
  /**
   * The tenant's lifecycle flag and creation date. Serialized because the admin table
   * renders `Stato` and `Data Creazione` columns off them — without the two fields the
   * screen could show neither, and an operator could not tell a suspended tenant from a
   * live one.
   */
  active: boolean;
  createdAt: Date;
}

/** A page of tenants, so `GET /api/tenants` can never become an unbounded dump. */
export interface TenantPage {
  items: TenantSummary[];
  total: number;
  limit: number;
  offset: number;
}

/** A member of the current tenant. */
export interface MemberSummary {
  userId: string;
  /**
   * The account behind the membership. Present so a member list can identify people
   * rather than uuids — without it the admin UI has to ask an administrator to type a
   * uuid to add a colleague. Only what a member list has to render; nothing else about
   * the account crosses the module boundary.
   */
  email: string;
  name: string | null;
  role: TenantRole;
  active: boolean;
  createdAt: Date;
}

/**
 * A page of members. It used to be a bare array, which left the member screen with no
 * total to render and no page count to compute — "there is a next page" had to be guessed
 * from a full page of rows.
 */
export interface MemberPage {
  items: MemberSummary[];
  total: number;
  limit: number;
  offset: number;
}
