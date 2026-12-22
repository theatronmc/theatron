import { useState } from "react";
import { useTranslations } from "next-intl";
import { type RegionPolicy } from "@apeyron-engineering/shared-types";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useServerPermissions } from "@/api/server-permissions";
import { RegionPolicySettingsPanel } from "@/features/studio-world/components/world-map/region-policy/settings-panel";

export function RegionPolicySettings({
  open,
  onOpenChange,
  value,
  serverId,
  parentLabel,
  onChange,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: RegionPolicy;
  serverId?: string;
  parentLabel?: string;
  onChange: (value: RegionPolicy) => void;
}>) {
  const permissionView = useServerPermissions(serverId);
  const [dirty, setDirty] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const t = useTranslations("MapRegionPolicy");
  const requestOpenChange = (next: boolean) => {
    const blocked = !next && dirty;
    if (blocked) setLeaving(true);
    else onOpenChange(next);
  };
  return (
    <>
      <Dialog open={open} onOpenChange={requestOpenChange}>
        <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-7xl md:h-[min(92vh,920px)] md:max-h-none">
          <RegionPolicySettingsPanel
            value={value}
            permissionDraft={permissionView.data?.draft}
            parentLabel={parentLabel}
            onChange={onChange}
            onOpenChange={onOpenChange}
            onDirtyChange={setDirty}
          />
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={leaving}
        onOpenChange={setLeaving}
        title={t("discardTitle")}
        description={t("discardDescription")}
        confirmLabel={t("discardConfirm")}
        onConfirm={() => {
          setDirty(false);
          onOpenChange(false);
        }}
      />
    </>
  );
}
