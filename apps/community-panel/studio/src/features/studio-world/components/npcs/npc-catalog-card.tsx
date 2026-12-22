import { RawImage } from "@/components/ui/raw-image";
import type { CSSProperties } from "react";
import { Check } from "lucide-react";
import { cn } from "@/components/ui/utils";

export function NpcCatalogCard({
  image,
  imageFit,
  eyebrow,
  label,
  selected,
  testId,
  index,
  onClick,
}: Readonly<{
  image: string;
  imageFit: "contain" | "cover";
  eyebrow: string;
  label: string;
  selected: boolean;
  testId: string;
  index?: number;
  onClick: () => void;
}>) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={selected}
      style={index === undefined ? undefined : ({ "--stagger-index": index } as CSSProperties)}
      onClick={onClick}
      className={cn(
        "bg-surface-raised group relative aspect-[4/5] min-w-0 overflow-hidden rounded-[28px] text-left outline-none",
        "transition-[border-color,box-shadow,transform] duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)] hover:-translate-y-0.5 hover:border-border-strong focus-visible:ring-2 focus-visible:ring-ring",
        selected && "ring-primary/35 ring-2",
      )}
    >
      <RawImage
        src={image}
        alt=""
        loading="lazy"
        className={cn(
          "absolute inset-0 size-full transition-transform duration-[var(--duration-fast)] ease-[var(--ease-smooth-out)] group-hover:scale-[1.03]",
          imageFit === "contain" ? "object-contain p-2" : "object-cover",
        )}
      />
      <span
        aria-hidden
        className="from-background via-background/85 absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t to-transparent"
      />
      <span className="absolute inset-x-0 bottom-0 z-10 block min-w-0 p-2.5">
        <span className="text-primary block truncate text-[10px] font-semibold">{eyebrow}</span>
        <span className="mt-0.5 block truncate text-xs font-medium">{label}</span>
      </span>
      {selected ? (
        <span className="bg-primary text-primary-foreground absolute right-2 bottom-4 z-10 flex size-5 items-center justify-center rounded-full">
          <Check className="size-3.5" aria-hidden />
        </span>
      ) : null}
    </button>
  );
}
