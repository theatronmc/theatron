import type { TenantRole } from "./database/enums/tenant-role.enum.ts";

export interface TenantSummary {
  id: string;
  name: string;
  slug: string;
  callerRole: TenantRole | null;
  active: boolean;
  createdAt: Date;
}

export interface TenantPage {
  items: TenantSummary[];
  total: number;
  limit: number;
  offset: number;
}

export interface MemberSummary {
  userId: string;
  email: string;
  name: string | null;
  role: TenantRole;
  active: boolean;
  createdAt: Date;
}

export interface MemberPage {
  items: MemberSummary[];
  total: number;
  limit: number;
  offset: number;
}
