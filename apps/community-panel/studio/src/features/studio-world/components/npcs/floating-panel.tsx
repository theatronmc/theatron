"use client";

import type { CSSProperties, ReactNode, RefObject } from "react";
import { MotionConfig, motion, useDragControls } from "framer-motion";
import { GripVertical, Minus, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/components/ui/utils";
import { useIsMobile } from "@/components/ui/use-mobile";
import { useResponsiveOpen } from "@/hooks/use-responsive-open";
import { CrossFade } from "@/components/motion/cross-fade";

const STACKED_BELOW = 1024;
const SPRING = { type: "spring", stiffness: 380, damping: 34 } as const;

export function FloatingPanel({
  icon: Icon,
  title,
  initial,
  width = 320,
  chrome = true,
  fill = false,
  initialOpen = { wide: false, narrow: false },
  constraintsRef,
  children,
}: Readonly<{
  icon: LucideIcon;
  title: string;
  initial: { top: number; left?: number; right?: number; center?: boolean; centerOffset?: number };
  width?: number;
  chrome?: boolean;
  initialOpen?: { wide: boolean; narrow: boolean };
  fill?: boolean;
  constraintsRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
}>) {
  const stacked = useIsMobile(STACKED_BELOW);
  const { open, setOpen } = useResponsiveOpen(!stacked, initialOpen);
  const controls = useDragControls();

  let panel: ReactNode;
  if (!open) {
    panel = (
      <motion.div layout="position" className="flex">
        <CrossFade contentKey="pill" className="flex items-center gap-1 py-1.5 pr-4 pl-1.5 max-lg:py-3 max-lg:pl-4">
          <Grip controls={controls} />
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="text-muted-foreground hover:text-foreground flex items-center gap-2 text-[11px] font-semibold tracking-[0.14em] uppercase transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]"
          >
            <Icon className="text-primary size-4 shrink-0" aria-hidden />
            {title}
          </button>
        </CrossFade>
      </motion.div>
    );
  } else if (chrome) {
    panel = (
      <motion.div layout="position" className={cn("flex flex-col", fill && "lg:h-[calc(100dvh-7rem)]")}>
        <CrossFade contentKey="card" className="flex min-h-0 flex-1 flex-col">
          <Handle icon={Icon} title={title} controls={controls} onClose={() => setOpen(false)} />
          <div
            className={cn(
              "overflow-y-auto px-4 pb-4",
              fill ? "max-h-[62dvh] min-h-0 flex-1 lg:max-h-none" : "max-h-[62dvh]",
            )}
          >
            {children}
          </div>
        </CrossFade>
      </motion.div>
    );
  } else {
    panel = (
      <motion.div layout="position" className="relative pt-5">
        <CrossFade contentKey="bare">
          <div className="absolute top-0 left-1/2 z-10 -translate-x-1/2">
            <Handle icon={Icon} title={title} controls={controls} onClose={() => setOpen(false)} floating />
          </div>
          {children}
        </CrossFade>
      </motion.div>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <motion.div
        drag={!stacked}
        dragListener={false}
        dragControls={controls}
        dragMomentum={false}
        dragElastic={0.03}
        dragConstraints={constraintsRef}
        style={{
          top: initial.top,
          left: initial.center ? `calc(50% + ${initial.centerOffset ?? 0}px)` : initial.left,
          right: initial.right,
        }}
        className="pointer-events-auto z-20 max-lg:w-full max-lg:max-w-lg max-lg:shrink-0 max-lg:transform-none! lg:absolute"
      >
        <div className={cn(initial.center && "lg:-translate-x-1/2")}>
          <motion.div
            layout
            transition={SPRING}
            style={{ "--panel-width": `${width}px`, borderRadius: open ? 28 : 9999 } as CSSProperties}
            className={cn(
              "shadow-float overflow-hidden",
              open ? "w-full lg:w-(--panel-width)" : "w-fit",
              (!open || chrome) && "glass",
            )}
          >
            {panel}
          </motion.div>
        </div>
      </motion.div>
    </MotionConfig>
  );
}

function Grip({ controls }: Readonly<{ controls: ReturnType<typeof useDragControls> }>) {
  const t = useTranslations("NpcFloatingPanel");
  return (
    <button
      type="button"
      onPointerDown={(e) => controls.start(e)}
      aria-label={t("drag")}
      style={{ touchAction: "none" }}
      className="text-muted-foreground/70 hover:text-foreground hidden size-6 shrink-0 cursor-grab items-center justify-center rounded-full transition-colors active:cursor-grabbing lg:flex"
    >
      <GripVertical className="size-4" aria-hidden />
    </button>
  );
}

function Handle({
  icon: Icon,
  title,
  controls,
  onClose,
  floating,
}: Readonly<{
  icon: LucideIcon;
  title: string;
  controls: ReturnType<typeof useDragControls>;
  onClose: () => void;
  floating?: boolean;
}>) {
  const t = useTranslations("NpcFloatingPanel");
  return (
    <div
      className={cn("flex items-center gap-2", floating ? "glass shadow-float rounded-full px-2 py-1.5" : "px-3 py-3")}
    >
      <Grip controls={controls} />
      <Icon className="text-primary size-4 shrink-0" aria-hidden />
      <span className="flex-1 truncate text-[11px] font-semibold tracking-[0.14em] uppercase">{title}</span>
      <button
        type="button"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={onClose}
        aria-label={t("minimize")}
        className="text-muted-foreground hover:text-foreground -mr-1 flex size-6 shrink-0 items-center justify-center rounded-full"
      >
        <Minus className="size-4" aria-hidden />
      </button>
    </div>
  );
}
