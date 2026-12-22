"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import type { LucideIcon } from "lucide-react";
import { Lock, Search, Settings2, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ElectricBorder } from "@/components/ui/electric-border";
import { Input } from "@/components/ui/input";
import { useServerNavigationGuard } from "@/components/navigation/server-save-guard";
import { cn } from "@/components/ui/utils";
import { focusOnMount } from "@/lib/focus-on-mount";

export interface AuthoringPickerItem<T> {
  id: string;
  label: string;
  hint: string;
  /** Additional creator-facing terms (including provider-neutral aliases) used by search. */
  searchTerms?: readonly string[];
  group: string;
  value: T;
  icon?: LucideIcon;
  badge?: string;
  selected?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  restriction?: { action?: { href: string; color: string | null } };
}

/** Keep mounted and toggle `open` so AnimatePresence can play the exit. */
export function AuthoringPickerDialog<T>({
  open,
  title,
  searchPlaceholder,
  emptyLabel,
  items,
  groupOrder,
  status,
  onPick,
  onClose,
}: {
  open: boolean;
  title: string;
  searchPlaceholder: string;
  emptyLabel?: string;
  items: Array<AuthoringPickerItem<T>>;
  groupOrder?: string[];
  status?: ReactNode;
  onPick: (value: T) => void;
  onClose: () => void;
}) {
  const t = useTranslations("AuthoringChrome");
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      items.filter((item) =>
        `${item.label} ${item.hint} ${item.group} ${(item.searchTerms ?? []).join(" ")}`
          .toLowerCase()
          .includes(normalizedQuery),
      ),
    [items, normalizedQuery],
  );
  const groups = useMemo(() => groupedItems(filtered, groupOrder), [filtered, groupOrder]);
  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const dialog = (
    <MotionConfig reducedMotion="user">
      <AnimatePresence>
        {open ? (
          <motion.div
            key="authoring-picker"
            className="fixed inset-0 z-50 flex justify-center bg-background/58 px-4 py-[7vh] backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-label={title}
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
          >
            <motion.div
              className="flex h-fit max-h-full w-full max-w-3xl flex-col"
              onClick={(event) => event.stopPropagation()}
              initial={{ opacity: 0, y: 18, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.99 }}
              transition={{ type: "spring", stiffness: 420, damping: 34 }}
            >
              <motion.div
                className="bg-surface-raised flex items-center gap-3 rounded-[28px] px-4 py-3 shadow-2xl"
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.04, duration: 0.18, ease: "easeOut" }}
              >
                <Search className="text-muted-foreground size-5" aria-hidden />
                <Input
                  ref={focusOnMount}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={searchPlaceholder}
                  className="border-0 bg-transparent shadow-none focus-visible:ring-0"
                />
                <Button type="button" variant="ghost" onClick={onClose}>
                  {t("pickerClose")}
                </Button>
              </motion.div>
              <div className="scroll-fade-y mt-2 min-h-0 overflow-x-hidden overflow-y-auto px-2 pt-4 pb-8 [--scroll-fade-bottom:2rem] [--scroll-fade-top:1rem]">
                {status}
                {groups.length > 0 ? (
                  <div className="space-y-4">
                    {groups.map((group, groupIndex) => (
                      <motion.section
                        key={group.label}
                        initial={{ opacity: 0, y: 12 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.06 + groupIndex * 0.035, duration: 0.2, ease: "easeOut" }}
                      >
                        <h2 className="text-muted-foreground mb-1.5 px-1 text-xs font-semibold tracking-wider uppercase">
                          {group.label}
                        </h2>
                        <div className="grid gap-3 px-1 pb-1">
                          {group.items.map((item, index) => (
                            <PickerButton key={item.id} item={item} index={index} onPick={onPick} onClose={onClose} />
                          ))}
                        </div>
                      </motion.section>
                    ))}
                  </div>
                ) : (
                  <p className="text-muted-foreground px-1 text-sm">{emptyLabel ?? t("pickerEmpty")}</p>
                )}
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </MotionConfig>
  );
  return typeof document === "undefined" ? null : createPortal(dialog, document.body);
}

function iconTileClass(locked: boolean, selected: boolean): string {
  if (locked) return "bg-muted text-muted-foreground";
  return selected ? "bg-primary text-primary-foreground" : "bg-primary/15 text-primary";
}

function PickerButton<T>({
  item,
  index,
  onPick,
  onClose,
}: {
  item: AuthoringPickerItem<T>;
  index: number;
  onPick: (value: T) => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const guard = useServerNavigationGuard();
  const Icon = item.icon ?? (item.selected ? Sparkles : Settings2);
  const locked = item.restriction;
  const action = locked?.action;
  const inert = !!item.disabled && !action;
  const interactive = !item.disabled || !!action;

  const button = (
    <motion.button
      type="button"
      disabled={inert}
      title={item.disabled ? item.disabledReason : undefined}
      onClick={() => {
        if (!action) {
          onPick(item.value);
          return;
        }
        onClose();
        guard.requestTransition(() => router.push(action.href));
      }}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={interactive ? { y: -1, scale: 1.006 } : undefined}
      whileTap={interactive ? { scale: 0.994 } : undefined}
      transition={{ delay: Math.min(index, 6) * 0.018, duration: 0.18, ease: "easeOut" }}
      className={cn(
        "group bg-surface-raised flex min-h-16 w-full items-center gap-3 rounded-[20px] border p-3 text-left",
        "transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]",
        !item.disabled &&
          "border-transparent hover:bg-primary hover:text-primary-foreground focus-visible:bg-primary focus-visible:text-primary-foreground",
        locked && "border-border hover:border-foreground/25 focus-visible:border-foreground/25",
        action && "cursor-pointer",
        inert && "cursor-not-allowed",
        item.disabled && !locked && "border-transparent opacity-45",
        item.selected && "border-primary/55",
      )}
    >
      <span
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-2xl",
          iconTileClass(!!locked, !!item.selected),
          !item.disabled && "group-hover:bg-primary-foreground/15 group-focus-visible:bg-primary-foreground/15",
          !item.disabled &&
            !item.selected &&
            "group-hover:text-primary-foreground group-focus-visible:text-primary-foreground",
        )}
      >
        <Icon className="size-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("block text-sm font-semibold", locked && "text-muted-foreground")}>{item.label}</span>
        <span
          className={cn(
            "text-muted-foreground mt-1 line-clamp-2 block text-xs",
            !item.disabled && "group-hover:text-primary-foreground/80 group-focus-visible:text-primary-foreground/80",
          )}
        >
          {item.disabled ? (item.disabledReason ?? item.hint) : item.hint}
        </span>
      </span>
      {locked && (
        <span
          className="bg-foreground/5 grid size-8 shrink-0 place-items-center rounded-full"
          style={action?.color ? { color: action.color } : undefined}
        >
          <Lock className="size-4" aria-hidden />
        </span>
      )}
      {!locked && item.badge ? <Badge>{item.badge}</Badge> : null}
    </motion.button>
  );

  return action?.color ? (
    <ElectricBorder color={action.color} borderRadius={20} glowOpacity={0} className="rounded-[20px]">
      {button}
    </ElectricBorder>
  ) : (
    button
  );
}

function groupedItems<T>(
  items: Array<AuthoringPickerItem<T>>,
  groupOrder?: string[],
): Array<{ label: string; items: Array<AuthoringPickerItem<T>> }> {
  const labels = [...new Set(items.map((item) => item.group))];
  const orderedLabels = groupOrder
    ? [
        ...groupOrder.filter((label) => labels.includes(label)),
        ...labels.filter((label) => !groupOrder.includes(label)),
      ]
    : labels;
  return orderedLabels
    .map((label) => ({ label, items: items.filter((item) => item.group === label) }))
    .filter((group) => group.items.length > 0);
}
