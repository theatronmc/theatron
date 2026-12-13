import { useTranslations } from "next-intl";
import { regionPermissionState, type RegionPolicy, type RegionPolicyStateField } from "@apeyron-engineering/shared-types";
import { AlertTriangle } from "lucide-react";
import { type StateSpec } from "@/features/studio-world/components/world-map/region-policy-catalog";
import { cn } from "@/components/ui/utils";
import { RegionPolicyStateSwitch } from "@/features/studio-world/components/world-map/region-policy/state-switch";

export function StateRow({
  spec,
  value,
  fullRow,
  parentLabel,
  warning,
  onChange,
}: {
  spec: StateSpec;
  value: RegionPolicy[RegionPolicyStateField];
  fullRow: boolean;
  parentLabel?: string;
  warning?: "entryExitBlocked" | "invincibleDamage";
  onChange: (value: "inherit" | "allow" | "deny") => void;
}) {
  const t = useTranslations("MapRegionPolicy");
  const label = t(`field.${spec.field}`);
  return (
    <div
      className={cn(
        "grid min-w-0 gap-2 md:grid-cols-[minmax(0,1fr)_12rem] md:items-center",
        fullRow && "xl:grid-cols-[minmax(0,1fr)_max-content]",
      )}
    >
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {spec.help ? (
          <p className="text-muted-foreground text-xs">{t(`help.${spec.field}` as never)}</p>
        ) : null}
        {warning ? (
          <p className="text-warning mt-1 flex items-center gap-1 text-xs">
            <AlertTriangle className="size-3" aria-hidden />
            {t(`warning.${warning}`)}
          </p>
        ) : null}
      </div>
      <RegionPolicyStateSwitch
        label={label}
        value={typeof value === "string" ? value : regionPermissionState(value)}
        parentLabel={parentLabel}
        onChange={onChange}
      />
    </div>
  );
}
