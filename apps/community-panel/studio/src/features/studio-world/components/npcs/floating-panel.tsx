"use client";

import { useState, type ReactNode, type RefObject } from "react";
import { MotionConfig, motion, useDragControls } from "framer-motion";
import { GripVertical, Minus, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/components/ui/utils";
import { CrossFade } from "@/components/motion/cross-fade";

const SPRING = { type: "spring", stiffness: 380, damping: 34 } as const;

// Separate drag and layout wrappers so their transforms do not compete.
export function FloatingPanel({
  icon: Icon,
  title,
  initial,
  width = 320,
  chrome = true,
  fill = false,
  initialOpen = false,
  constraintsRef,
  children,
}: {
  icon: LucideIcon;
  title: string;
  /** Anchor with top and either left or right. */
  initial: { top: number; left?: number; right?: number; center?: boolean; centerOffset?: number };
  width?: number;
  chrome?: boolean;
  initialOpen?: boolean;
  /** Give the expanded chrome a fixed available height and a scrolling body. */
  fill?: boolean;
  constraintsRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(initialOpen);
  const controls = useDragControls();

  return (
    <MotionConfig reducedMotion="user">
      <motion.div
        drag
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
        className="pointer-events-auto absolute z-20"
      >
        <div className={cn(initial.center && "-translate-x-1/2")}>
          <motion.div
            layout
            transition={SPRING}
            style={{ width: open ? width : undefined, borderRadius: open ? 28 : 9999 }}
            className={cn(
              "shadow-float overflow-hidden",
              (!open || chrome) && "glass",
            )}
          >
          {!open ? (
            <motion.div layout="position" className="flex">
              <CrossFade contentKey="pill" className="flex items-center gap-1 py-1.5 pr-4 pl-1.5">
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
          ) : chrome ? (
            <motion.div
              layout="position"
              className={cn("flex flex-col", fill && "h-[calc(100dvh-7rem)]")}
            >
              <CrossFade contentKey="card" className="flex min-h-0 flex-1 flex-col">
                <Handle icon={Icon} title={title} controls={controls} onClose={() => setOpen(false)} />
                <div
                  className={cn(
                    "overflow-y-auto px-4 pb-4",
                    fill ? "min-h-0 flex-1" : "max-h-[62dvh]",
                  )}
                >
                  {children}
                </div>
              </CrossFade>
            </motion.div>
          ) : (
            <motion.div layout="position" className="relative pt-5">
              <CrossFade contentKey="bare">
                <div className="absolute top-0 left-1/2 z-10 -translate-x-1/2">
                  <Handle
                    icon={Icon}
                    title={title}
                    controls={controls}
                    onClose={() => setOpen(false)}
                    floating
                  />
                </div>
                {children}
              </CrossFade>
            </motion.div>
          )}
          </motion.div>
        </div>
      </motion.div>
    </MotionConfig>
  );
}

function Grip({ controls }: { controls: ReturnType<typeof useDragControls> }) {
  const t = useTranslations("NpcFloatingPanel");
  return (
    <button
      type="button"
      onPointerDown={(e) => controls.start(e)}
      aria-label={t("drag")}
      style={{ touchAction: "none" }}
      className="text-muted-foreground/70 hover:text-foreground flex size-6 shrink-0 cursor-grab items-center justify-center rounded-full transition-colors active:cursor-grabbing"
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
}: {
  icon: LucideIcon;
  title: string;
  controls: ReturnType<typeof useDragControls>;
  onClose: () => void;
  floating?: boolean;
}) {
  const t = useTranslations("NpcFloatingPanel");
  return (
    <div
      className={cn(
        "flex items-center gap-2",
        floating ? "glass shadow-float rounded-full px-2 py-1.5" : "px-3 py-3",
      )}
    >
      <Grip controls={controls} />
      <Icon className="text-primary size-4 shrink-0" aria-hidden />
      <span className="flex-1 truncate text-[11px] font-semibold tracking-[0.14em] uppercase">
        {title}
      </span>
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
