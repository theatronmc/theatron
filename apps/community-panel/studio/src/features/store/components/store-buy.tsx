"use client";

import { useTranslations } from "next-intl";
import { Link2, ShoppingCart } from "lucide-react";
import { SELF_HOSTED_PRODUCT_KINDS, type SelfHostedProductKind } from "@apeyron-engineering/store-contract/schemas";
import type { StoreErrorCode, StoreProduct } from "@apeyron-engineering/store-contract";
import { storeRefusal, useStoreCheckout, useStoreLink, useStoreLinkActions } from "@/api/store";
import { useAuthorization } from "@/components/auth/authorization";
import { Button } from "@/components/ui/button";
import { connectToStore } from "../connect";
import { StoreInstall } from "./store-install";
import { StoreActionColumn, StoreNote } from "./store-note";

/** The store's refusals of a checkout Buy has its own sentence for; any other is `failed`. */
const BUY_REFUSALS: Partial<Record<StoreErrorCode, "noLongerOnSale" | "connectAgain" | "rateLimited">> = {
  PRODUCT_NOT_FOUND: "noLongerOnSale",
  PRODUCT_NOT_SELLABLE: "noLongerOnSale",
  CREDENTIAL_INVALID: "connectAgain",
  RATE_LIMITED: "rateLimited",
};

const sellable = (kind: string): kind is SelfHostedProductKind => (SELF_HOSTED_PRODUCT_KINDS as readonly string[]).includes(kind);

/**
 * Buy, in a product's details. Only a workspace linked to its store buys, and, like linking, only
 * an administrator: the purchase is paid by the store workspace the link names. Buy asks the
 * engine to open a checkout (it holds the credential) and sends the browser to the store's own
 * checkout page; nothing here takes a payment. An unlinked workspace is offered Connect instead,
 * and an item the workspace already owns shows whether it is installed.
 */
export function StoreBuy({ product, storeName }: { product: StoreProduct; storeName: string }) {
  const t = useTranslations("Store.buy");
  const { isWorkspaceAdmin } = useAuthorization();
  const link = useStoreLink();
  const { start } = useStoreLinkActions();
  const checkout = useStoreCheckout();
  const price = product.prices.find((offer) => offer.currency === "EUR" && offer.kind === "one_time");
  const kind = product.kind;
  // What the workspace owns is installed, not bought again.
  if (product.owned) return kind === "item" ? <StoreInstall productId={product.id} storeName={storeName} /> : null;
  if (!price || !sellable(kind) || !link.data || link.data.state === "unavailable") return null;

  const note = (text: string, role: "status" | "alert" = "status") => <StoreNote alert={role === "alert"}>{text}</StoreNote>;

  if (link.data.state !== "linked") {
    const pending = link.data.state === "pending";
    return (
      <StoreActionColumn data-testid="store-connect-prompt">
        {note(t(pending ? "finishConnecting" : isWorkspaceAdmin ? "connectFirst" : "askAdminToConnect", { name: storeName }))}
        {isWorkspaceAdmin && !pending ? (
          <Button
            size="sm"
            variant="secondary"
            loading={start.isPending}
            onClick={() => connectToStore(start)}
          >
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
