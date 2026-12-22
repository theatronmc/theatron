"use client";

import { useRef } from "react";
import { useTranslations } from "next-intl";
import { ArrowLeft, Pencil, Workflow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/components/ui/utils";

export function FlowHeader({
  title,
  onBack,
  editable = false,
  onTitleChange,
}: Readonly<{
  title: string;
  onBack: () => void;
  editable?: boolean;
  onTitleChange?: (title: string) => void;
}>) {
  const t = useTranslations("FlowScoped");
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <header className="bg-surface-raised flex h-14 shrink-0 items-center border-b border-border/50 px-4">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          size="icon-sm"
          aria-label={t("header.back")}
          onClick={onBack}
          className="rounded-full"
        >
          <ArrowLeft />
        </Button>
        <span className="bg-primary/12 text-primary grid size-9 shrink-0 place-items-center rounded-2xl">
          <Workflow className="size-4" aria-hidden />
        </span>
        <label
          className={cn(
            "group flex min-w-0 items-center gap-2 border-b border-border-strong pb-0.5 transition-colors",
            editable && "focus-within:border-primary",
          )}
        >
          <Input
            ref={inputRef}
            value={title}
            readOnly={!editable}
            onChange={(event) => onTitleChange?.(event.target.value)}
            aria-label={t("header.flowName")}
            className="h-8 w-[min(24rem,calc(100vw-13rem))] rounded-none bg-transparent px-0 text-base font-semibold shadow-none ring-0 focus-visible:ring-0 md:text-base"
          />
          <Pencil
            aria-hidden
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-colors",
              editable && "group-focus-within:text-primary",
            )}
          />
        </label>
      </div>
    </header>
  );
}
