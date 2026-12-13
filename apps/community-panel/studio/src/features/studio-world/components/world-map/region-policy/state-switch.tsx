import { useTranslations } from "next-intl";
import { Check, Slash, X } from "lucide-react";
import { type RegionPolicyState, regionPolicyInheritLabel } from "@/features/studio-world/components/world-map/region-policy/policy-copy";
import { PolicyIconSwitch } from "@/features/studio-world/components/world-map/region-policy/policy-icon-switch";

export function RegionPolicyStateSwitch({
  label,
  value,
  parentLabel,
  onChange,
}: {
  label: string;
  value: RegionPolicyState;
  parentLabel?: string;
  onChange: (value: RegionPolicyState) => void;
}) {
  const t = useTranslations("MapRegionPolicy");
  const options = [
    {
      value: "deny",
      label: t("state.block"),
      icon: X,
      active: "bg-destructive text-destructive-foreground",
      idle: "text-destructive-text/65 hover:bg-destructive/10 hover:text-destructive-text",
    },
    {
      value: "inherit",
      label: regionPolicyInheritLabel(t, parentLabel),
      icon: Slash,
      active: "bg-surface-raised text-foreground",
      idle: "text-muted-foreground hover:bg-surface-raised/70 hover:text-foreground",
    },
    {
      value: "allow",
      label: t("state.allow"),
      icon: Check,
      active: "bg-primary text-primary-foreground",
      idle: "text-primary/65 hover:bg-primary/10 hover:text-primary",
    },
  ] as const;

  return (
    <PolicyIconSwitch
      label={label}
      value={value}
      options={options}
      onChange={onChange}
    />
  );
}
