import { ImageOff } from "lucide-react";
import { useTranslations } from "next-intl";

export function NpcPreviewUnavailable({ typeName }: Readonly<{ typeName: string }>) {
  const t = useTranslations("NpcPreviewUnavailable");
  return (
    <div
      className="relative flex min-h-0 w-full flex-1 items-center justify-center"
      data-testid="npc-preview-unavailable"
      role="status"
    >
      <div className="border-border bg-background/75 flex max-w-xs flex-col items-center gap-2 rounded-xs border px-6 py-5 text-center shadow-lg backdrop-blur">
        <ImageOff className="text-muted-foreground size-5" aria-hidden />
        <p className="text-sm font-medium">{t("title")}</p>
        <p className="text-muted-foreground text-xs">{typeName}</p>
      </div>
    </div>
  );
}
