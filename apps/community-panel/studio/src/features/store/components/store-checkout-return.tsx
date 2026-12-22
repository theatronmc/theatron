"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { CircleCheck, CircleX, Clock, TimerOff, Undo2, type LucideIcon } from "lucide-react";
import type { OrderState, StoreErrorCode } from "@apeyron-engineering/store-contract";
import { CHECKOUT_RETURN_QUERY, checkoutSessionIdSchema } from "@apeyron-engineering/store-contract/schemas";
import { storeRefusal, useStoreOrder, useStoreStatus } from "@/api/store";
import { PageHeader } from "@/components/admin/page-header";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";

type Copy = "pending" | "paid" | "failed" | "refunded" | "expired" | "unknown";

/** Each way a purchase can stand, said once: by the order's state, or by the store's refusal. */
const SHOWN: Record<Copy, { icon: LucideIcon; testId?: string }> = {
  pending: { icon: Clock, testId: "checkout-pending" },
  paid: { icon: CircleCheck, testId: "checkout-paid" },
  failed: { icon: CircleX, testId: "checkout-failed" },
  refunded: { icon: Undo2 },
  expired: { icon: TimerOff, testId: "checkout-expired" },
  unknown: { icon: CircleX, testId: "checkout-unknown" },
};
const BY_STATE: Record<OrderState, Copy> = { pending: "pending", paid: "paid", failed: "failed", refunded: "refunded" };
const BY_REFUSAL: Partial<Record<StoreErrorCode, Copy>> = { CHECKOUT_EXPIRED: "expired", ORDER_NOT_FOUND: "unknown" };

/**
 * Where a purchase lands after the store's checkout page. It shows the session's order as the
 * store reports it and asks again while it is pending: the browser's return proves nothing, and a
 * purchase is paid only once the store has the payment provider's confirmation.
 */
export function StoreCheckoutReturn() {
  const t = useTranslations("Store.checkout");
  return (
    <div className="flex flex-col gap-6">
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
    const { icon, testId } = SHOWN[copy];
    return (
      <EmptyState
        icon={icon}
        title={t(`${copy}Title`, { name })}
        description={t(`${copy}Body`, { name, products })}
        action={
          <Button variant="secondary" asChild>
            <Link href="/workspace/store">{t("backToStore")}</Link>
          </Button>
        }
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
      <EmptyState tone="error" title={t("loadFailed", { name })} onRetry={() => void order.refetch()} retryLabel={t("tryAgain")} />
    );
  }
  if (!order.data) return <Skeleton className="h-64 w-full rounded-lg" />;
  const products = order.data.lines.map((line) => (line.quantity > 1 ? `${line.title} × ${line.quantity}` : line.title)).join(", ");
  return shown(BY_STATE[order.data.state], products);
}
