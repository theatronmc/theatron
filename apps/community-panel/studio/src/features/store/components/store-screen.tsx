"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Store } from "lucide-react";
import type { StoreProduct } from "@apeyron-engineering/store-contract";
import { useStoreStatus } from "@/api/store";
import { useWorkspaceScope } from "@/lib/workspace-scope";
import { PageHeader } from "@/components/admin/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { StoreShelf, type StoreHolding } from "./store-shelf";

export interface StoreScreenProps {
  action?: (product: StoreProduct) => ReactNode;
  detailsAction?: (product: StoreProduct, store: { name: string }) => ReactNode;
  holding?: (product: StoreProduct) => StoreHolding | null;
  aside?: ReactNode | ((store: { name: string }) => ReactNode);
}

export function StoreScreen({ action, detailsAction, holding, aside }: Readonly<StoreScreenProps>) {
  const t = useTranslations("Store");
  const { tenantId } = useWorkspaceScope();
  const status = useStoreStatus();
  const store = status.data;
  const [givenName, setGivenName] = useState<string | null>(null);
  const shownName = givenName ?? (store?.enabled ? store.name : "");
  let actions: ReactNode;
  if (store?.enabled) actions = typeof aside === "function" ? aside({ name: givenName ?? store.name }) : aside;

  let body: ReactNode;
  if (!tenantId) {
    body = <EmptyState icon={Store} title={t("noWorkspace")} />;
  } else if (status.isPending) {
    body = <Skeleton className="h-64 w-full rounded-lg" />;
  } else if (status.isError) {
    body = (
      <EmptyState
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
        detailsAction={detailsAction && ((product) => detailsAction(product, { name: shownName }))}
        holding={holding}
        onStoreName={setGivenName}
      />
    );
  } else {
    body = <EmptyState icon={Store} title={t("off.title")} description={t("off.description")} />;
  }
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={store?.enabled ? t("description", { name: givenName ?? store.name }) : undefined}
        actions={actions}
      />
      {body}
    </div>
  );
}
