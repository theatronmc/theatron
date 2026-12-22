export abstract class LinkedAccounts {
  abstract findAllForUser(userId: string): Promise<Array<{ provider: string; email: string | null; createdAt: Date }>>;
  abstract deleteAllForUser(userId: string): Promise<void>;
}

export abstract class AccountEvents {
  abstract findAllForUser(userId: string): Promise<
    Array<{
      name: string;
      props: Record<string, unknown>;
      tenantId: string | null;
      createdAt: Date;
    }>
  >;
  abstract deleteAllForUser(userId: string): Promise<void>;
}
