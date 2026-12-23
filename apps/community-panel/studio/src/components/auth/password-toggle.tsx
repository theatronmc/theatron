"use client";

import { EyeIcon, EyeOffIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { IconSwap } from "@apeyron-engineering/shared-components/motion";
import { IconButton } from "@/components/ui/icon-button";

export function PasswordToggle({ shown, onToggle }: Readonly<{ shown: boolean; onToggle: () => void }>) {
  const tCommon = useTranslations("Common");
  return (
    <IconButton
      size="xs"
      aria-label={shown ? tCommon("hidePassword") : tCommon("showPassword")}
      onClick={onToggle}
      className="text-muted-foreground hover:text-foreground"
    >
      <IconSwap swapKey={shown ? "hide" : "show"}>{shown ? <EyeOffIcon /> : <EyeIcon />}</IconSwap>
    </IconButton>
  );
}
