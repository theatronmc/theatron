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

/** The store's refusals of a checkout Buy has its own sentence for; any other is `failed`. */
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

/**
 * Buy, in a product's details. Only a workspace linked to its store buys, and, like linking, only
 * an administrator: the purchase is paid by the store workspace the link names. Buy asks the
 * engine to open a checkout (it holds the credential) and sends the browser to the store's own
 * checkout page; nothing here takes a payment. An unlinked workspace is offered Connect instead.
 *
 * The engine's library says what is owned (the store's shelf does not): an item it lists shows its
 * install state rather than Buy, and until the library answers an item shows nothing, so Buy is
 * never offered for what the workspace may already own. A refunded item whose copy stays shows
 * both: how its copy stands, and Buy, since buying it again brings back its updates. The store
 * refuses a second purchase of what is owned (`PRODUCT_ALREADY_OWNED`), and Buy says so.
 */
export function StoreBuy({ product, storeName }: Readonly<{ product: StoreProduct; storeName: string }>) {
  const library = useStoreLibrary(product.kind === "item");
  const kind = product.kind;
  // Whether the workspace owns the item is the library's to say: nothing until it does.
  if (kind === "item" && !product.owned && !library.data) return null;
  const listed = kind === "item" ? library.data?.products.find((owned) => owned.productId === product.id) : undefined;
  const install = kind === "item" ? <StoreInstall productId={product.id} storeName={storeName} /> : null;
  // What the workspace owns is installed, not bought again.
  if (product.owned || (listed && !listed.refunded)) return install;
  if (!listed) return <BuyAction product={product} storeName={storeName} />;
  return (
    <div className="flex flex-col items-end gap-4">
      {install}
      <BuyAction product={product} storeName={storeName} />
    </div>
  );
}

/** Buy itself: Connect first for an unlinked workspace, a note for a member, else the button. */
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

/**
 * What the workspace holds of each item, from the engine's library (the store's shelf does not
 * know): owned, or refunded while its installed copy stays. Null leaves it to the shelf.
 */
export function useStoreHolding(): (product: StoreProduct) => StoreHolding | null {
  const library = useStoreLibrary();
  return (product) => {
    const owned =
      product.kind === "item" ? library.data?.products.find((entry) => entry.productId === product.id) : undefined;
    if (!owned) return null;
    return owned.refunded ? "refunded" : "owned";
  };
}
