"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { CircleAlert, CircleX, Clock, CreditCard, Download, SearchX, TimerOff, Undo2, type LucideIcon } from "lucide-react";
import type { OrderLine, OrderState, StoreErrorCode, StoreInstallResult, StoreLibrary } from "@apeyron-engineering/store-contract";
import { CHECKOUT_RETURN_QUERY, checkoutSessionIdSchema } from "@apeyron-engineering/store-contract/schemas";
import { storeRefusal, useStoreInstall, useStoreOrder, useStoreStatus } from "@/api/store";
import { useAuthorization } from "@/components/auth/authorization";
import { PageHeader } from "@/components/admin/page-header";
import { Button } from "@/components/ui/button";
import { EmptyState, type EmptyStateTone } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { storeFailureState } from "./store-failure";
import { installFailureCopy } from "./store-state";

type Copy = "pending" | "failed" | "refunded" | "expired" | "unknown";

/**
 * Each way a purchase can stand, said once: by the order's state, or by the store's refusal. A wait
 * that ends by itself is `progress`; what went wrong at the store, not here, is `warning`.
 */
const SHOWN: Record<Copy, { icon: LucideIcon; tone: EmptyStateTone; testId?: string }> = {
  pending: { icon: CreditCard, tone: "progress", testId: "checkout-pending" },
  failed: { icon: CircleX, tone: "error", testId: "checkout-failed" },
  refunded: { icon: Undo2, tone: "info" },
  expired: { icon: TimerOff, tone: "warning", testId: "checkout-expired" },
  unknown: { icon: SearchX, tone: "warning", testId: "checkout-unknown" },
};
const BY_STATE: Record<OrderState, Copy | "paid"> = { pending: "pending", paid: "paid", failed: "failed", refunded: "refunded" };
const BY_REFUSAL: Partial<Record<StoreErrorCode, Copy>> = { CHECKOUT_EXPIRED: "expired", ORDER_NOT_FOUND: "unknown" };

/**
 * Where a purchase lands after the store's checkout page. It shows the session's order as the
 * store reports it and asks again while it is pending: the browser's return proves nothing, and a
 * purchase is paid only once the store has the payment provider's confirmation.
 */
export function StoreCheckoutReturn() {
  const t = useTranslations("Store.checkout");
  return (
    <div className="flex flex-1 flex-col gap-6">
      <PageHeader title={t("title")} />
      <PurchaseState />
    </div>
  );
}

function PurchaseState() {
  const t = useTranslations("Store.checkout");
  const sessionId = useSearchParams().get(CHECKOUT_RETURN_QUERY) ?? "";
  const valid = checkoutSessionIdSchema.safeParse(sessionId).success;
  const status = useStoreStatus();
  const name = status.data?.enabled ? status.data.name : t("theStore");
  const order = useStoreOrder(valid ? sessionId : "");

  const shown = (copy: Copy, products = "") => {
    const { icon, tone, testId } = SHOWN[copy];
    return (
      <EmptyState
        fill
        tone={tone}
        icon={icon}
        title={t(`${copy}Title`, { name })}
        description={t(`${copy}Body`, { name, products })}
        action={<BackToStore />}
        data-testid={testId}
      />
    );
  };

  if (!valid) return shown("unknown");
  const code = storeRefusal(order.error);
  const refusal = code ? BY_REFUSAL[code] : undefined;
  if (refusal) return shown(refusal);
  if (order.isError) {
    return (
      <EmptyState
        fill
        {...storeFailureState(order.error)}
        title={t("loadFailed", { name })}
        onRetry={() => void order.refetch()}
        retryLabel={t("tryAgain")}
      />
    );
  }
  if (!order.data) return <Skeleton className="h-64 w-full rounded-lg" />;
  const products = order.data.lines.map((line) => (line.quantity > 1 ? `${line.title} × ${line.quantity}` : line.title)).join(", ");
  const state = BY_STATE[order.data.state];
  if (state === "paid") return <PaidPurchase lines={order.data.lines} products={products} name={name} />;
  return shown(state, products);
}

/** Back, the way out of every state of this page: after what the page says, never before it. */
function BackToStore() {
  const t = useTranslations("Store.checkout");
  return (
    <Button variant="secondary" asChild>
      <Link href="/workspace/store">{t("backToStore")}</Link>
    </Button>
  );
}

/**
 * Whether everything installable a purchase bought is installed: each item, and each bundle's items
 * (a bundle the library does not list yet is still being prepared).
 */
export function purchaseInstalled(lines: readonly OrderLine[], library: StoreLibrary): boolean {
  const wanted = lines.filter((line) => line.ref.type === "item" || line.ref.type === "bundle");
  return (
    wanted.length > 0 &&
    wanted.every((line) => {
      const products = library.products.filter((product) =>
        line.ref.type === "item" ? product.productId === line.ref.id : product.bundleIds?.includes(line.ref.id),
      );
      return products.length > 0 && products.every((product) => product.state === "installed");
    })
  );
}

/** What can be installed from a purchase: items, on their own or in a bundle. */
const installable = (lines: readonly OrderLine[]) => lines.some((line) => line.ref.type === "item" || line.ref.type === "bundle");

/**
 * A paid purchase, in one state with how its install went. Once it is paid, an administrator's
 * return installs it at once: the engine fetches the delivery, verifies it and installs it, and
 * this says how that went, with Try again when it did not. Other members are told an administrator
 * installs. The store may still be preparing a fresh purchase; then it says so and offers to try
 * again. An install that failed is never shown as a plain success.
 */
function PaidPurchase({ lines, products, name }: { lines: readonly OrderLine[]; products: string; name: string }) {
  const t = useTranslations("Store.checkout");
  const tInstall = useTranslations("Store.install");
  const { isWorkspaceAdmin } = useAuthorization();
  const { mutateAsync } = useStoreInstall();
  // Kept here, not read off the mutation: the request starts from an effect, and the answer must
  // land even when the effect's first run is discarded (React's development double mount).
  const [run, setRun] = useState<{ pending: boolean; data?: StoreInstallResult; failed?: boolean }>({ pending: false });
  const start = useCallback(() => {
    setRun({ pending: true });
    mutateAsync().then(
      (data) => setRun({ pending: false, data }),
      () => setRun({ pending: false, failed: true }),
    );
  }, [mutateAsync]);
  const started = useRef(false);
  const wanted = installable(lines) && isWorkspaceAdmin;
  useEffect(() => {
    if (!wanted || started.current) return;
    started.current = true;
    start();
  }, [wanted, start]);

  // One place that changes as the install goes: installing turns into installed, or into what failed.
  const paid = (description: string, testId: string, tone: EmptyStateTone = "success") => (
    <EmptyState
      fill
      tone={tone}
      icon={tone === "progress" ? Download : undefined}
      title={t("paidTitle")}
      description={description}
      action={<BackToStore />}
      data-testid={testId}
    />
  );
  const retry = (
    <div className="flex flex-wrap justify-center gap-2">
      <Button loading={run.pending} onClick={start}>
        {t("tryAgain")}
      </Button>
      <BackToStore />
    </div>
  );
  const notInstalled = (description: string, testId: string) => (
    <EmptyState
      fill
      tone="error"
      icon={CircleAlert}
      title={t("installFailedTitle")}
      description={description}
      action={retry}
      data-testid={testId}
    />
  );

  if (!installable(lines)) return paid(t("paidBody", { products }), "checkout-paid");
  if (!isWorkspaceAdmin) return paid(t("adminInstalls", { products, count: lines.length }), "checkout-paid");
  if (run.failed) return notInstalled(tInstall("requestFailed"), "purchase-install-error");
  const result = run.data;
  if (!result) return paid(t("installing", { products }), "purchase-installing", "progress");
  const failed = result.outcomes.find((outcome) => outcome.state === "failed");
  if (failed) return notInstalled(tInstall(`failures.${installFailureCopy(failed.failure)}`, { name }), "purchase-install-failed");
  if (purchaseInstalled(lines, result.library)) return paid(t("installed", { products, count: lines.length }), "purchase-installed");
  return (
    <EmptyState
      fill
      tone="info"
      icon={Clock}
      title={t("paidTitle")}
      description={t("notReady", { name })}
      action={retry}
      data-testid="purchase-install-not-ready"
    />
  );
}
