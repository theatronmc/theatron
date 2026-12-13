import { useTranslations } from "next-intl";
import { Check, ShieldCheck, Slash, X } from "lucide-react";
import { type RegionPermissionMode, regionPolicyInheritLabel } from "@/features/studio-world/components/world-map/region-policy/policy-copy";
import { PolicyIconSwitch } from "@/features/studio-world/components/world-map/region-policy/policy-icon-switch";

export function RegionPermissionModeSwitch({
  label,
  value,
  parentLabel,
  onChange,
}: {
  label: string;
  value: RegionPermissionMode;
  parentLabel?: string;
  onChange: (value: RegionPermissionMode) => void;
}) {
  const t = useTranslations("MapRegionPolicy");
  const options = [
    {
      value: "nobody",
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
      value: "everyone",
      label: t("state.allow"),
      icon: Check,
      active: "bg-primary text-primary-foreground",
      idle: "text-primary/65 hover:bg-primary/10 hover:text-primary",
    },
    {
      value: "roles",
      label: t("state.role"),
      icon: ShieldCheck,
      active: "bg-flow-trigger/15 text-flow-trigger",
      idle: "text-flow-trigger/65 hover:bg-flow-trigger/10 hover:text-flow-trigger",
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
