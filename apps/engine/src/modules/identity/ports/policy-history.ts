export interface PolicyRecord {
  policyVersion: string;
  documents: string[];
  context: string;
  source: string;
  acceptedAt: Date;
  ip: string | null;
  userAgent: string | null;
}

export abstract class PolicyHistory {
  abstract forUser(userId: string): Promise<PolicyRecord[]>;
}
