"use client";

import { Coins } from "lucide-react";
import { useTranslations } from "next-intl";
import type { StorePrice } from "@apeyron-engineering/store-contract";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/components/ui/utils";
import { useFormatLocale } from "@/i18n/use-format-locale";

/** One amount in its price's currency: euros as text, coins as the number and the coin mark. */
export function PriceAmount({
  price,
  amount,
  iconClassName,
}: Readonly<{
  price: Pick<StorePrice, "currency" | "kind" | "interval">;
  /** Minor units for EUR, whole coins for COIN, as the store sends them. */
  amount: number;
  iconClassName?: string;
}>) {
  const t = useTranslations("Store.product");
  const locale = useFormatLocale();
  return (
    <>
      {price.currency === "EUR" ? (
        new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" }).format(amount / 100)
      ) : (
        <span aria-label={t("coins", { count: amount })} className="inline-flex items-center gap-1">
          <span className="tabular-nums">{new Intl.NumberFormat(locale).format(amount)}</span>
          <Coins aria-hidden className={cn("text-status-warning size-4", iconClassName)} />
        </span>
      )}
      {price.kind === "recurring" && price.interval ? t(`per.${price.interval}`) : null}
    </>
  );
}

/** What the workspace pays now, "Free" at zero, with the list price struck beside it when the two differ. */
export function StorePriceTag({
  price,
  className,
  listClassName,
  iconClassName,
}: Readonly<{
  price: StorePrice;
  className?: string;
  listClassName?: string;
  iconClassName?: string;
}>) {
  const t = useTranslations("Store.product");
  return (
    <span className={cn("flex items-baseline gap-2 font-semibold tabular-nums", className)}>
      {price.unitAmount === 0 ? (
        t("free")
      ) : (
        <PriceAmount price={price} amount={price.unitAmount} iconClassName={iconClassName} />
      )}
      {price.listAmount !== price.unitAmount ? (
        <s className={cn("text-muted-foreground text-caption font-normal", listClassName)}>
          <PriceAmount price={price} amount={price.listAmount} iconClassName="size-3" />
        </s>
      ) : null}
    </span>
  );
}

/** Whether the workspace holds the product (owned, or refunded while its copy stays), else the offer's promotion. */
export function HoldingBadge({
  owned,
  refunded,
  offer,
}: Readonly<{ owned: boolean; refunded: boolean; offer: string | null }>) {
  const t = useTranslations("Store.product");
  if (refunded) return <Badge tone="warning">{t("refunded")}</Badge>;
  if (owned) return <Badge tone="success">{t("owned")}</Badge>;
  return offer ? <Badge tone="info">{offer}</Badge> : null;
}

/** The promotion behind the offer, as a badge's words: what the plan includes, or a sale. */
export function useOfferLabel(): (price: StorePrice) => string | null {
  const t = useTranslations("Store.product");
  const locale = useFormatLocale();
  return ({ promotion }) => {
    if (!promotion) return null;
    const offer = promotion.percentOff === 100 ? t("free") : t("percentOff", { percent: promotion.percentOff });
    if (!promotion.endsAt) return offer;
    const date = new Date(promotion.endsAt).toLocaleDateString(locale, { day: "numeric", month: "short" });
    return t("offerUntil", { offer, date });
  };
}
