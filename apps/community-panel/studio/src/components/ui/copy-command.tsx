"use client";

import { Check, Copy } from "lucide-react";
import { useTranslations } from "next-intl";
import { IconSwap, TextMorph } from "@apeyron-engineering/shared-components/motion";
import { useCopied } from "@/hooks/use-copied";
import { cn } from "@/components/ui/utils";
import { ignoreBrowserRefusalAsync } from "@/lib/ignore-browser-refusal";

interface CopyCommandProps {
  command: string;
  label?: string;
}

export function CopyCommand({ command, label }: Readonly<CopyCommandProps>) {
  const t = useTranslations("UiCopyCommand");
  const [copied, flashCopied] = useCopied();

  async function handleCopy() {
    if (await ignoreBrowserRefusalAsync(() => navigator.clipboard.writeText(command))) flashCopied();
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={label ? t("copyNamed", { label }) : t("copy")}
      className={cn(
        "group bg-surface-raised hover:bg-overlay flex cursor-pointer items-center justify-between gap-3 text-left transition-colors",
        label ? "w-auto rounded-full px-4 py-2.5 text-sm font-medium" : "w-full rounded-2xl p-4 font-mono text-sm",
      )}
    >
      {label ? (
        <TextMorph text={copied ? t("copied") : label} className="font-sans" />
      ) : (
        <code className="text-foreground min-w-0 flex-1 overflow-x-auto whitespace-nowrap">{command}</code>
      )}
      <IconSwap swapKey={copied ? "copied" : "copy"} className="shrink-0">
        {copied ? (
          <Check className="size-4 text-primary" />
        ) : (
          <Copy className="size-4 text-muted-foreground group-hover:text-foreground transition-colors" />
        )}
      </IconSwap>
    </button>
  );
}
