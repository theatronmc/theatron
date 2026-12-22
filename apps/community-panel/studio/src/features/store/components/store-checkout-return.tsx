"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { CircleCheck, CircleX, Clock, TimerOff, Undo2, type LucideIcon } from "lucide-react";
import type {
  OrderLine,
  OrderState,
  StoreErrorCode,
  StoreInstallResult,
  StoreLibrary,
} from "@apeyron-engineering/store-contract";
import { CHECKOUT_RETURN_QUERY, checkoutSessionIdSchema } from "@apeyron-engineering/store-contract/schemas";
import { storeRefusal, useStoreInstall, useStoreOrder, useStoreStatus } from "@/api/store";
import { useAuthorization } from "@/components/auth/authorization";
import { PageHeader } from "@/components/admin/page-header";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { installFailureCopy } from "./store-install";
import { StoreActionColumn, StoreNote } from "./store-note";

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
      <EmptyState
        tone="error"
        title={t("loadFailed", { name })}
        onRetry={() => void order.refetch()}
        retryLabel={t("tryAgain")}
      />
    );
  }
  if (!order.data) return <Skeleton className="h-64 w-full rounded-lg" />;
  const products = order.data.lines
    .map((line) => (line.quantity > 1 ? `${line.title} × ${line.quantity}` : line.title))
    .join(", ");
  const state = BY_STATE[order.data.state];
  if (state !== "paid") return shown(state, products);
  return (
    <div className="flex flex-col gap-4">
      {shown(state, products)}
      <PurchaseInstall lines={order.data.lines} name={name} />
    </div>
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
const installable = (lines: readonly OrderLine[]) =>
  lines.some((line) => line.ref.type === "item" || line.ref.type === "bundle");

/**
 * Once a purchase is paid, an administrator's return installs it at once: the engine fetches the
 * delivery, verifies it and installs it, and this says how that went. Other members are told an
 * administrator installs. The store may still be preparing a fresh purchase; then it says so and
 * offers to try again.
 */
function PurchaseInstall({ lines, name }: { lines: readonly OrderLine[]; name: string }) {
  const t = useTranslations("Store.install");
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
  if (!installable(lines)) return null;

  const line = (text: string, role: "status" | "alert" = "status", testId?: string, retry = false) => (
    <StoreActionColumn align="center" data-testid={testId}>
      <StoreNote alert={role === "alert"} size="body">
        {text}
      </StoreNote>
      {retry ? (
        <Button size="sm" variant="secondary" loading={run.pending} onClick={start}>
          {t("tryAgain")}
        </Button>
      ) : null}
    </StoreActionColumn>
  );

  if (!isWorkspaceAdmin) return line(t("adminsInstall"));
  if (run.failed) return line(t("requestFailed"), "alert", "purchase-install-error", true);
  const result = run.data;
  if (!result) return line(t("installing"), "status", "purchase-installing");
  const failed = result.outcomes.find((outcome) => outcome.state === "failed");
  if (failed) {
    return line(
      t(`failures.${installFailureCopy(failed.failure)}`, { name }),
      "alert",
      "purchase-install-failed",
      true,
    );
  }
  return purchaseInstalled(lines, result.library)
    ? line(t("installedAfterPurchase"), "status", "purchase-installed")
    : line(t("notReady", { name }), "status", "purchase-install-not-ready", true);
}
