import { useEffect, useRef, type ComponentProps, type CSSProperties } from "react";
import { Check, Minus } from "lucide-react";
import { cn } from "./utils";

/**
 * `indeterminate` sets the DOM property (there is no attribute for it) and shows a dash; the
 * browser still reports `checked` as it was, and `aria-checked="mixed"` tells assistive tech.
 */
export function Checkbox({
  className,
  indeterminate = false,
  ref,
  ...props
}: Omit<ComponentProps<"input">, "type"> & { indeterminate?: boolean }) {
  const inner = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (inner.current) inner.current.indeterminate = indeterminate;
  }, [indeterminate]);

  return (
    <span className="relative inline-flex shrink-0">
      <input
        {...props}
        ref={(node) => {
          inner.current = node;
          if (typeof ref === "function") ref(node);
          else if (ref) ref.current = node;
        }}
        type="checkbox"
        aria-checked={indeterminate ? "mixed" : undefined}
        className={cn(
          "t-check [transition-property:background,border-color,box-shadow]! peer border-border-strong bg-surface-raised checked:border-primary checked:bg-primary indeterminate:border-primary indeterminate:bg-primary size-4 cursor-pointer appearance-none rounded-xs border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50",
          "aria-invalid:border-destructive",
          className,
        )}
      />
      <Check
        aria-hidden="true"
        style={{ "--check-len": 24 } as CSSProperties}
        className="t-check-mark text-primary-foreground pointer-events-none absolute inset-0 m-auto size-3 peer-indeterminate:opacity-0"
      />
      <Minus
        aria-hidden="true"
        className="text-primary-foreground pointer-events-none absolute inset-0 m-auto size-3 opacity-0 peer-indeterminate:opacity-100"
      />
    </span>
  );
}
