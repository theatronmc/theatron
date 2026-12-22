import { GripVertical, MapPinned, Trash2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/utils";

export function PatrolRoutePanel({
  pointCount,
  selectedIndex,
  onSelectIndex,
  onDragStartPoint,
  onListDrop,
  onUseNpcPosition,
  onDeleteSelected,
  onClose,
}: Readonly<{
  pointCount: number;
  selectedIndex: number | null;
  onSelectIndex: (index: number) => void;
  onDragStartPoint: (index: number) => void;
  onListDrop: (event: React.DragEvent<HTMLButtonElement>, targetIndex: number) => void;
  onUseNpcPosition: () => void;
  onDeleteSelected: () => void;
  onClose: () => void;
}>) {
  const t = useTranslations("NpcPatrolEditor");
  return (
    <div className="absolute top-4 right-4 w-[min(360px,calc(100vw-2rem))] rounded-2xl bg-overlay/95 p-3 shadow-xl">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <MapPinned className="size-4 text-primary" />
            {t("title")}
          </p>
          <p className="text-muted-foreground mt-1 text-xs">{t("hint")}</p>
        </div>
        <Button type="button" variant="ghost" size="icon" aria-label={t("close")} onClick={onClose}>
          <X className="size-4" />
        </Button>
      </div>

      <div className="mt-3 space-y-1.5">
        {pointCount === 0 ? (
          <p className="text-muted-foreground rounded-xs bg-surface-raised p-3 text-xs">{t("addPoints")}</p>
        ) : (
          Array.from({ length: pointCount }, (_, index) => (
            <button
              key={index}
              type="button"
              draggable
              onDragStart={() => onDragStartPoint(index)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => onListDrop(event, index)}
              onClick={() => onSelectIndex(index)}
              className={cn(
                "flex h-9 w-full items-center gap-2 rounded-full px-3 text-left text-xs transition-colors",
                selectedIndex === index ? "bg-primary/15 text-primary" : "bg-surface-raised text-foreground",
              )}
            >
              <GripVertical className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{t("point", { number: index + 1 })}</span>
            </button>
          ))
        )}
      </div>

      {pointCount < 2 ? <p className="text-muted-foreground mt-2 text-xs">{t("addPoints")}</p> : null}

      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={onUseNpcPosition}>
          {t("useNpcPosition")}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          disabled={selectedIndex === null}
          onClick={onDeleteSelected}
        >
          <Trash2 className="mr-1.5 size-3.5" />
          {t("deletePoint")}
        </Button>
      </div>
      <Button type="button" size="sm" className="mt-2 w-full" onClick={onClose}>
        {t("done")}
      </Button>
    </div>
  );
}
