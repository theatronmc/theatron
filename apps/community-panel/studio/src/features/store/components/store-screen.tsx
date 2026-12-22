"use client";

import { useState, type ComponentType, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Store } from "lucide-react";
import { PRICE_CURRENCIES, type PriceCurrency, type StoreProduct } from "@apeyron-engineering/store-contract";
import { useStoreStatus } from "@/api/store";
import { useWorkspaceScope } from "@/lib/workspace-scope";
import { PageHeader } from "@/components/admin/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { StoreShelf, type StoreHolding } from "./store-shelf";
import type { StoreProductStateProps } from "./store-state";

export interface StoreScreenProps {
  action?: (product: StoreProduct) => ReactNode;
  details?: ComponentType<StoreProductStateProps>;
  holding?: (product: StoreProduct) => StoreHolding | null;
  aside?: ReactNode | ((store: { name: string }) => ReactNode);
  notice?: ReactNode | ((store: { name: string }) => ReactNode);
  currencies?: readonly PriceCurrency[];
}

export function StoreScreen({
  action,
  details,
  holding,
  aside,
  notice,
  currencies = PRICE_CURRENCIES,
}: Readonly<StoreScreenProps>) {
  const t = useTranslations("Store");
  const { tenantId } = useWorkspaceScope();
  const status = useStoreStatus();
  const store = status.data;
  const [givenName, setGivenName] = useState<string | null>(null);
  const shownName = givenName ?? (store?.enabled ? store.name : "");
  let actions: ReactNode;
  let line: ReactNode;
  if (store?.enabled) {
    actions = typeof aside === "function" ? aside({ name: shownName }) : aside;
    line = typeof notice === "function" ? notice({ name: shownName }) : notice;
  }

  let body: ReactNode;
  if (!tenantId) {
    body = <EmptyState fill tone="info" icon={Store} title={t("noWorkspace")} />;
  } else if (status.isPending) {
    body = <Skeleton className="h-64 w-full rounded-lg" />;
  } else if (status.isError) {
    body = (
      <EmptyState
        fill
        tone="error"
        title={t("loadFailed")}
        onRetry={() => void status.refetch()}
        retryLabel={t("tryAgain")}
      />
    );
  } else if (status.data.enabled) {
    body = (
      <StoreShelf
        action={action}
        details={details}
        currencies={currencies}
        holding={holding}
        onStoreName={setGivenName}
      />
    );
  } else {
    body = <EmptyState fill tone="info" icon={Store} title={t("off.title")} description={t("off.description")} />;
  }
  return (
    <div className="flex flex-1 flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={store?.enabled ? t("description", { name: givenName ?? store.name }) : undefined}
        actions={actions}
      />
      {line}
      {body}
    </div>
  );
}
