"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  CircleAlert,
  CircleX,
  Clock,
  CreditCard,
  Download,
  SearchX,
  TimerOff,
  Undo2,
  type LucideIcon,
} from "lucide-react";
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
import { EmptyState, type EmptyStateTone } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { storeFailureState } from "./store-failure";
import { installFailureCopy } from "./store-state";

type Copy = "pending" | "failed" | "refunded" | "expired" | "unknown";

const SHOWN: Record<Copy, { icon: LucideIcon; tone: EmptyStateTone; testId?: string }> = {
  pending: { icon: CreditCard, tone: "progress", testId: "checkout-pending" },
  failed: { icon: CircleX, tone: "error", testId: "checkout-failed" },
  refunded: { icon: Undo2, tone: "info" },
  expired: { icon: TimerOff, tone: "warning", testId: "checkout-expired" },
  unknown: { icon: SearchX, tone: "warning", testId: "checkout-unknown" },
};
const BY_STATE: Record<OrderState, Copy | "paid"> = {
  pending: "pending",
  paid: "paid",
  failed: "failed",
  refunded: "refunded",
};
const BY_REFUSAL: Partial<Record<StoreErrorCode, Copy>> = { CHECKOUT_EXPIRED: "expired", ORDER_NOT_FOUND: "unknown" };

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
  const products = order.data.lines
    .map((line) => (line.quantity > 1 ? `${line.title} × ${line.quantity}` : line.title))
    .join(", ");
  const state = BY_STATE[order.data.state];
  if (state === "paid") return <PaidPurchase lines={order.data.lines} products={products} name={name} />;
  return shown(state, products);
}

function BackToStore() {
  const t = useTranslations("Store.checkout");
  return (
    <Button variant="secondary" asChild>
      <Link href="/workspace/store">{t("backToStore")}</Link>
    </Button>
  );
}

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

const installable = (lines: readonly OrderLine[]) =>
  lines.some((line) => line.ref.type === "item" || line.ref.type === "bundle");

function PaidPurchase({
  lines,
  products,
  name,
}: Readonly<{ lines: readonly OrderLine[]; products: string; name: string }>) {
  const t = useTranslations("Store.checkout");
  const tInstall = useTranslations("Store.install");
  const { isWorkspaceAdmin } = useAuthorization();
  const { mutateAsync } = useStoreInstall();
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
  if (failed)
    return notInstalled(
      tInstall(`failures.${installFailureCopy(failed.failure)}`, { name }),
      "purchase-install-failed",
    );
  if (purchaseInstalled(lines, result.library))
    return paid(t("installed", { products, count: lines.length }), "purchase-installed");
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
