import { Input } from "@/components/ui/input";
import { cn } from "@/components/ui/utils";
import { focusOnMount } from "@/lib/focus-on-mount";

export function InlineNameInput({
  label,
  value,
  disabled,
  className,
  onRename,
  onFinish,
}: Readonly<{
  label: string;
  value: string;
  disabled: boolean;
  className?: string;
  onRename: (name: string) => void;
  onFinish: (name: string) => void;
}>) {
  return (
    <Input
      ref={focusOnMount}
      aria-label={label}
      value={value}
      maxLength={160}
      disabled={disabled}
      onInput={(event) => onRename(event.currentTarget.value)}
      onBlur={(event) => onFinish(event.currentTarget.value.trim())}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.preventDefault();
        event.currentTarget.blur();
      }}
      className={cn(
        "caret-primary h-8 min-w-0 rounded-none bg-transparent py-0 font-semibold shadow-none focus-visible:underline focus-visible:decoration-primary/60 focus-visible:underline-offset-4 focus-visible:ring-0",
        className,
      )}
    />
  );
}
