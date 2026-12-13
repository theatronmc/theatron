import { FlaskConical } from "lucide-react";
import type { ReactNode } from "react";
import { type MechanicsT } from "@/features/studio-items/components/mechanics/mechanic-types";

export function MechanicEmptyState({ add, t }: { add: ReactNode; t: MechanicsT }) {
  return (
        <div className="flex min-h-64 flex-1 flex-col items-center justify-center gap-4 rounded-[28px] bg-surface-raised p-6 text-center">
          <FlaskConical className="size-10 text-primary" />
          <h3 className="font-semibold">{t("ui.emptyTitle")}</h3>
          <p className="max-w-md text-sm text-muted-foreground">
            {t("ui.emptyBody")}
          </p>
          {add}
        </div>
  );
}
