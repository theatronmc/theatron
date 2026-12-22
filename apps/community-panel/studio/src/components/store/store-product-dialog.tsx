"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import type { StoreBundleComponent, StoreProduct } from "@apeyron-engineering/store-contract";
import { BedrockCoverageBadge } from "@/components/item-display/bedrock-coverage";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/components/ui/utils";
import { bundleSlides, productBedrockCoverage } from "@/lib/store-product-artwork";
import { useStoreLabels } from "@/hooks/use-store-labels";
import { HoldingBadge, OfferBadge, StorePriceTag, useOfferLabel } from "./price-amount";
import { StoreProductMedia, StoreProductThumb } from "./store-product-media";

const STAGE_HEIGHT = "h-72 md:h-full md:min-h-[480px]";

interface Details {
  product: StoreProduct;
  owned: boolean;
  refunded?: boolean;
  tags?: ReactNode;
  note?: ReactNode;
  action?: ReactNode;
}

export function StoreProductDialog({
  open,
  onOpenChange,
  ...details
}: Details &
  Readonly<{
    open: boolean;
    onOpenChange: (open: boolean) => void;
  }>) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[90vh] gap-0 overflow-hidden p-0 sm:max-w-5xl"
        {...(details.product.description ? {} : { "aria-describedby": undefined })}
      >
        <ProductDetails key={details.product.id} {...details} />
      </DialogContent>
    </Dialog>
  );
}

const ARROW_KEY_TARGETS = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="slider"]';

function takesArrowKeys(target: EventTarget | null) {
  return target instanceof Element && target.closest(ARROW_KEY_TARGETS) !== null;
}

function ProductDetails({ product, owned, refunded = false, tags, note, action }: Readonly<Details>) {
  const t = useTranslations("Store.product");
  const offerLabel = useOfferLabel();
  const labels = useStoreLabels();
  const slides = bundleSlides(product.components);
  const [index, setIndex] = useState(0);
  const bundle = slides.length > 0;
  const coverage = productBedrockCoverage(product);
  const [price] = product.prices;
  const offer = price ? offerLabel(price) : null;
  const count = slides.length;
  const step = useCallback((by: number) => setIndex((value) => (value + by + count) % count), [count]);

  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const dialog = sectionRef.current?.closest<HTMLElement>('[role="dialog"]');
    if (!dialog || count < 2) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || takesArrowKeys(event.target)) return;
      if (event.key === "ArrowLeft") step(-1);
      if (event.key === "ArrowRight") step(1);
    };
    dialog.addEventListener("keydown", onKeyDown);
    return () => dialog.removeEventListener("keydown", onKeyDown);
  }, [count, step]);

  return (
    <section
      ref={sectionRef}
      aria-roledescription={bundle ? "carousel" : undefined}
      aria-label={bundle ? t("bundleContents") : undefined}
      className="grid max-h-[90vh] md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]"
    >
      <div className="bg-background/40 relative min-h-0 overflow-hidden rounded-md md:rounded-none">
        {bundle ? (
          <CarouselStage slides={slides} index={index} onStep={step} />
        ) : (
          <StoreProductMedia product={product} live cornerSide="left" className={STAGE_HEIGHT} />
        )}
      </div>
      <div className="flex min-h-0 flex-col gap-5 pt-5 md:gap-6 md:overflow-y-auto md:p-8">
        <DialogHeader className="gap-2 text-left md:pr-8">
          <p className="text-overline text-muted-foreground uppercase">{labels.product(product)}</p>
          <DialogTitle className="text-title-1">{product.title}</DialogTitle>
          {product.description ? (
            <DialogDescription className="text-body whitespace-pre-line">{product.description}</DialogDescription>
          ) : null}
        </DialogHeader>
        <div className="hidden flex-col gap-2 has-[>:not(:empty)]:flex">
          <div className="flex flex-wrap items-center gap-2 empty:hidden">
            {coverage ? <BedrockCoverageBadge coverage={coverage} /> : null}
            {tags === undefined ? (
              <HoldingBadge owned={owned} refunded={refunded} offer={offer} />
            ) : (
              <>
                {owned || refunded ? null : <OfferBadge offer={offer} />}
                {tags}
              </>
            )}
          </div>
          {note}
        </div>
        {bundle ? <ContentsList slides={slides} index={index} onSelect={setIndex} /> : null}
        <OfferPanel price={price} action={action} />
      </div>
    </section>
  );
}

function CarouselStage({
  slides,
  index,
  onStep,
}: Readonly<{
  slides: StoreBundleComponent[];
  index: number;
  onStep: (by: number) => void;
}>) {
  const t = useTranslations("Store.product");
  const labels = useStoreLabels();
  const current = slides[index];
  if (!current) return null;
  const many = slides.length > 1;
  return (
    <>
      <div
        key={current.productId}
        role="group"
        aria-roledescription="slide"
        aria-label={t("slideLabel", { position: index + 1, total: slides.length, title: current.title })}
        className="h-full"
      >
        <StoreProductMedia product={current} live cornerSide="left" className={STAGE_HEIGHT} />
      </div>
      {many ? (
        <>
          <StageArrow label={t("previous")} className="left-4" onClick={() => onStep(-1)}>
            <ChevronLeft aria-hidden />
          </StageArrow>
          <StageArrow label={t("next")} className="right-4" onClick={() => onStep(1)}>
            <ChevronRight aria-hidden />
          </StageArrow>
        </>
      ) : null}
      <div className="pointer-events-none absolute inset-x-4 bottom-4 flex items-end justify-between gap-3">
        <div className="bg-background/70 min-w-0 rounded-md px-3.5 py-2 backdrop-blur">
          <p className="text-overline text-muted-foreground uppercase">{labels.product(current)}</p>
          <p className="text-label truncate">{current.title}</p>
        </div>
        {many ? (
          <span className="bg-background/70 text-caption shrink-0 rounded-full px-2.5 py-1 tabular-nums backdrop-blur">
            {index + 1} / {slides.length}
          </span>
        ) : null}
      </div>
    </>
  );
}

function StageArrow({
  label,
  className,
  onClick,
  children,
}: Readonly<{
  label: string;
  className: string;
  onClick: () => void;
  children: ReactNode;
}>) {
  return (
    <Button
      type="button"
      variant="glass"
      size="icon"
      aria-label={label}
      onClick={onClick}
      className={cn("absolute top-1/2 z-10 -translate-y-1/2", className)}
    >
      {children}
    </Button>
  );
}

function ContentsList({
  slides,
  index,
  onSelect,
}: Readonly<{
  slides: StoreBundleComponent[];
  index: number;
  onSelect: (index: number) => void;
}>) {
  const t = useTranslations("Store.product");
  const labels = useStoreLabels();
  return (
    <div className="flex min-h-0 flex-col gap-3">
      <h3 className="text-label flex items-baseline justify-between">
        {t("contents")}
        <span className="text-caption text-muted-foreground tabular-nums">
          {t("productCount", { count: slides.length })}
        </span>
      </h3>
      <ul className="-mx-1 flex max-h-72 flex-col gap-1.5 overflow-y-auto px-1 py-1">
        {slides.map((slide, position) => (
          <li key={slide.productId}>
            <button
              type="button"
              aria-label={t("showSlide", { title: slide.title })}
              aria-current={position === index}
              onClick={() => onSelect(position)}
              className={cn(
                "flex w-full items-center gap-3 rounded-md p-2 pr-3 text-left transition-colors outline-none",
                position === index ? "bg-surface-raised ring-primary/50 ring-1" : "hover:bg-surface-raised/60",
              )}
            >
              <StoreProductThumb product={slide} />
              <span className="min-w-0 flex-1">
                <span className="text-overline text-muted-foreground block uppercase">{labels.product(slide)}</span>
                <span className="text-label block truncate">{slide.title}</span>
              </span>
              {slide.quantity > 1 ? (
                <span className="text-caption text-muted-foreground shrink-0 tabular-nums">× {slide.quantity}</span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function OfferPanel({
  price,
  action,
}: Readonly<{ price: StoreProduct["prices"][number] | undefined; action?: ReactNode }>) {
  if (!price && !action) return null;
  return (
    <div className="bg-surface-raised/60 mt-auto flex min-h-[calc(var(--control-md)+2rem)] items-center justify-between gap-4 rounded-md px-5 py-4">
      {price ? (
        <StorePriceTag
          price={price}
          className="text-title-2 shrink-0"
          listClassName="text-body"
          iconClassName="size-6"
        />
      ) : (
        <span />
      )}
      {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
    </div>
  );
}
