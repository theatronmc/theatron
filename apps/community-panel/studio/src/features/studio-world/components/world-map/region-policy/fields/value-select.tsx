import { useTranslations } from "next-intl";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/components/ui/utils";
import { regionPolicyInheritLabel } from "@/features/studio-world/components/world-map/region-policy/policy-copy";

export function ValueSelect({
  label,
  help,
  fullRow = false,
  value,
  values,
  parentLabel,
  onChange,
}: {
  label: string;
  help?: string;
  fullRow?: boolean;
  value: string;
  values: Record<string, string>;
  parentLabel?: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslations("MapRegionPolicy");
  return (
    <div
      className={cn(
        "grid min-w-0 gap-2 md:grid-cols-[minmax(0,1fr)_12rem] md:items-center",
        fullRow && "xl:grid-cols-[minmax(0,1fr)_max-content]",
      )}
    >
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {help ? <p className="text-muted-foreground text-xs">{help}</p> : null}
      </div>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger
          data-adaptive-width={fullRow ? "true" : undefined}
          className={cn(
            "w-full min-w-0 overflow-hidden",
            fullRow && "xl:w-auto xl:min-w-48 xl:max-w-full",
          )}
          aria-label={label}
        >
          <SelectValue className="!block min-w-0 flex-1 overflow-hidden text-left text-ellipsis whitespace-nowrap" />
        </SelectTrigger>
        <SelectContent>
          {Object.entries(values).map(([id, text]) => (
            <SelectItem key={id} value={id}>
              {id === "inherit" ? regionPolicyInheritLabel(t, parentLabel) : text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
