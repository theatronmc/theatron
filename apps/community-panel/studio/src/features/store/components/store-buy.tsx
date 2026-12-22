"use client";

import { useTranslations } from "next-intl";
import { Link2, ShoppingCart } from "lucide-react";
import { SELF_HOSTED_PRODUCT_KINDS, type SelfHostedProductKind } from "@apeyron-engineering/store-contract/schemas";
import type { StoreErrorCode, StoreProduct } from "@apeyron-engineering/store-contract";
import { storeRefusal, useStoreCheckout, useStoreLibrary, useStoreLink, useStoreLinkActions } from "@/api/store";
import { useAuthorization } from "@/components/auth/authorization";
import { Button } from "@/components/ui/button";
import { connectToStore } from "@/features/store/utils/connect";
import { StoreInstall } from "./store-install";
import { StoreActionColumn, StoreNote } from "./store-note";
import type { StoreHolding } from "./store-shelf";

const BUY_REFUSALS: Partial<
  Record<StoreErrorCode, "noLongerOnSale" | "alreadyOwned" | "connectAgain" | "rateLimited">
> = {
  PRODUCT_NOT_FOUND: "noLongerOnSale",
  PRODUCT_NOT_SELLABLE: "noLongerOnSale",
  PRODUCT_ALREADY_OWNED: "alreadyOwned",
  CREDENTIAL_INVALID: "connectAgain",
  RATE_LIMITED: "rateLimited",
};

const sellable = (kind: string): kind is SelfHostedProductKind =>
  (SELF_HOSTED_PRODUCT_KINDS as readonly string[]).includes(kind);

export function StoreBuy({ product, storeName }: Readonly<{ product: StoreProduct; storeName: string }>) {
  const library = useStoreLibrary(product.kind === "item");
  const kind = product.kind;
  if (kind === "item" && !product.owned && !library.data) return null;
  const listed = kind === "item" ? library.data?.products.find((owned) => owned.productId === product.id) : undefined;
  const install = kind === "item" ? <StoreInstall productId={product.id} storeName={storeName} /> : null;
  if (product.owned || (listed && !listed.refunded)) return install;
  if (!listed) return <BuyAction product={product} storeName={storeName} />;
  return (
    <div className="flex flex-col items-end gap-4">
      {install}
      <BuyAction product={product} storeName={storeName} />
    </div>
  );
}

function BuyAction({ product, storeName }: Readonly<{ product: StoreProduct; storeName: string }>) {
  const t = useTranslations("Store.buy");
  const { isWorkspaceAdmin } = useAuthorization();
  const link = useStoreLink();
  const { start } = useStoreLinkActions();
  const checkout = useStoreCheckout();
  const price = product.prices.find((offer) => offer.currency === "EUR" && offer.kind === "one_time");
  const kind = product.kind;
  if (!price || !sellable(kind) || !link.data || link.data.state === "unavailable") return null;

  const note = (text: string, role: "status" | "alert" = "status") => (
    <StoreNote alert={role === "alert"}>{text}</StoreNote>
  );

  if (link.data.state !== "linked") {
    const pending = link.data.state === "pending";
    const notLinkedKey = isWorkspaceAdmin ? "connectFirst" : "askAdminToConnect";
    return (
      <StoreActionColumn data-testid="store-connect-prompt">
        {note(
          t(pending ? "finishConnecting" : notLinkedKey, {
            name: storeName,
          }),
        )}
        {isWorkspaceAdmin && !pending ? (
          <Button size="sm" variant="secondary" loading={start.isPending} onClick={() => connectToStore(start)}>
            <Link2 aria-hidden />
            {t("connect", { name: storeName })}
          </Button>
        ) : null}
        {start.error ? note(t("failed", { name: storeName }), "alert") : null}
      </StoreActionColumn>
    );
  }

  if (!isWorkspaceAdmin) return note(t("adminsOnly"));

  const refusal = storeRefusal(checkout.error);
  const failure = t((refusal && BUY_REFUSALS[refusal]) || "failed", { name: storeName });
  return (
    <StoreActionColumn>
      <Button
        loading={checkout.isPending || checkout.isSuccess}
        onClick={() =>
          checkout.mutate(
            { lines: [{ ref: { type: kind, id: product.id }, priceId: price.id, quantity: 1 }] },
            { onSuccess: ({ checkoutUrl }) => window.location.assign(checkoutUrl) },
          )
        }
      >
        <ShoppingCart aria-hidden />
        {t("buy")}
      </Button>
      {checkout.error ? note(failure, "alert") : note(t("paysOn", { name: storeName }))}
    </StoreActionColumn>
  );
}

export function useStoreHolding(): (product: StoreProduct) => StoreHolding | null {
  const library = useStoreLibrary();
  return (product) => {
    const owned =
      product.kind === "item" ? library.data?.products.find((entry) => entry.productId === product.id) : undefined;
    if (!owned) return null;
    return owned.refunded ? "refunded" : "owned";
  };
}
