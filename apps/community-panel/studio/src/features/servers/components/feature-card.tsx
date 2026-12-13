"use client";

import type { CSSProperties } from "react";
import Image from "next/image";
import Link from "@/components/navigation/guarded-link";
import type { LucideIcon } from "lucide-react";
import { useSound } from "@/components/ui/sound";
import { cn } from "@/components/ui/utils";
import { ComingSoonBadge } from "@/components/ui/coming-soon-badge";

export function FeatureCard({
  image,
  eyebrow,
  title,
  href,
  onClick,
  icon: Icon,
  className,
  comingSoon = false,
  index,
}: {
  image: string;
  eyebrow: string;
  title: string;
  href?: string;
  onClick?: () => void;
  icon: LucideIcon;
  className?: string;
  comingSoon?: boolean;
  index?: number;
}) {
  const { play } = useSound();
  const base =
    "relative flex flex-1 items-end overflow-hidden rounded-[28px] p-4 text-left";
  const classes = cn("group", base, className);
  const style = { "--stagger-index": index } as CSSProperties;

  const inner = (
    <>
      <Image
        src={image}
        alt=""
        fill
        sizes="(min-width: 1024px) 50vw, 100vw"
        className="absolute inset-0 h-full w-full object-cover transition-transform duration-[var(--duration-slow)] ease-[var(--ease-smooth-out)] group-hover:scale-[1.05]"
      />
      <div className="from-background via-background/65 to-background/10 absolute inset-0 bg-gradient-to-t" />
      <div className="relative z-10">
        <p className="text-primary text-[10px] font-medium tracking-[0.16em] uppercase">
          {eyebrow}
        </p>
        <div className="text-foreground flex items-center gap-2">
          <Icon className="size-4" aria-hidden />
          <span className="font-semibold">{title}</span>
        </div>
      </div>
    </>
  );

  if (comingSoon) {
    return (
      <div aria-disabled="true" style={style} className={cn(base, "cursor-not-allowed", className)}>
        {inner}
        <ComingSoonBadge className="bg-secondary text-secondary-foreground border-border/60 absolute top-4 right-4 z-10 px-1.5 py-0 text-[10px]/[15px] font-medium tracking-wide uppercase" />
      </div>
    );
  }

  return onClick ? (
    <button
      type="button"
      onClick={() => {
        play("click");
        onClick();
      }}
      onPointerEnter={() => play("hover")}
      style={style}
      className={classes}
    >
      {inner}
    </button>
  ) : (
    <Link
      href={href ?? "#"}
      onPointerEnter={() => play("hover")}
      onClick={() => play("click")}
      style={style}
      className={classes}
    >
      {inner}
    </Link>
  );
}
