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
  /** A control for one product, e.g. a buy button, on its card and in its details (unless `details` says more). */
  action?: (product: StoreProduct) => ReactNode;
  /**
   * A product's state in its details, instead of `action` there: its tags, one sentence of status and
   * its buttons, derived together (`StoreProductState`). Mounted once per open dialog.
   */
  details?: ComponentType<StoreProductStateProps>;
  /** What the workspace holds of a product, when the store's shelf does not say it (a linked engine's library). */
  holding?: (product: StoreProduct) => StoreHolding | null;
  /** Beside the title, e.g. a cart button; a function gets the store's name as Studio shows it. */
  aside?: ReactNode | ((store: { name: string }) => ReactNode);
  /** One line between the header and the shelf, e.g. how the link stands; a function gets the store's name. */
  notice?: ReactNode | ((store: { name: string }) => ReactNode);
  /** The currencies this store sells in; the filter offers a choice only when there are two or more. */
  currencies?: readonly PriceCurrency[];
}

/**
 * The workspace's store, read from this engine. Without a store bound it says so calmly; without
 * `action` it shows prices and what the workspace holds, and nothing writes.
 */
export function StoreScreen({ action, details, holding, aside, notice, currencies = PRICE_CURRENCIES }: StoreScreenProps) {
  const t = useTranslations("Store");
  const { tenantId } = useWorkspaceScope();
  const status = useStoreStatus();
  const store = status.data;
  // A store that names itself is shown by that name; otherwise by its address (the status's name).
  const [givenName, setGivenName] = useState<string | null>(null);
  const shownName = givenName ?? (store?.enabled ? store.name : "");
  return (
    <div className="flex flex-1 flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={store?.enabled ? t("description", { name: givenName ?? store.name }) : undefined}
        actions={store?.enabled ? (typeof aside === "function" ? aside({ name: givenName ?? store.name }) : aside) : undefined}
      />
      {store?.enabled ? (typeof notice === "function" ? notice({ name: shownName }) : notice) : null}
      {!tenantId ? (
        <EmptyState fill tone="info" icon={Store} title={t("noWorkspace")} />
      ) : status.isPending ? (
        <Skeleton className="h-64 w-full rounded-lg" />
      ) : status.isError ? (
        <EmptyState fill tone="error" title={t("loadFailed")} onRetry={() => void status.refetch()} retryLabel={t("tryAgain")} />
      ) : status.data.enabled ? (
        <StoreShelf
          action={action}
          details={details}
          holding={holding}
          currencies={currencies}
          onStoreName={setGivenName}
        />
      ) : (
        <EmptyState fill tone="info" icon={Store} title={t("off.title")} description={t("off.description")} />
      )}
    </div>
  );
}
