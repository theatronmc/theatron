import { useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown } from "lucide-react";
import { cn } from "@/components/ui/utils";

export function RegionPolicySubAccordion({
  id,
  title,
  defaultOpen = false,
  children,
}: Readonly<{
  id: string;
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}>) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = `region-policy-sub-${id}`;

  return (
    <motion.div layout="position">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((current) => !current)}
        className="text-muted-foreground hover:text-foreground flex w-full items-center justify-between gap-3 py-3 text-left transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]"
      >
        <span className="text-sm font-medium">{title}</span>
        <ChevronDown
          aria-hidden
          className={cn(
            "size-4 shrink-0 transition-transform duration-[var(--duration-fast)] ease-[var(--ease-smooth-out)]",
            open && "rotate-180",
          )}
        />
      </button>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            id={bodyId}
            key="content"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="overflow-hidden"
          >
            <div className="pb-5 pt-1">{children}</div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </motion.div>
  );
}
