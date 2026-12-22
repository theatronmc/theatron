"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import type { PermissionRole } from "@apeyron-engineering/shared-types";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export function PermissionRoleRetirementDialog({
  open,
  role,
  roles,
  impact,
  pending,
  onOpenChange,
  onConfirm,
}: Readonly<{
  open: boolean;
  role: PermissionRole | null;
  roles: PermissionRole[];
  impact: { players: number; childRoles: number; tracks: number } | null;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (replacementRoleId: string | null) => void | Promise<void>;
}>) {
  const t = useTranslations("PermissionRetirement");
  const [replacementRoleId, setReplacementRoleId] = useState("none");

  useEffect(() => {
    if (open) setReplacementRoleId("none");
  }, [open, role?.id]);

  return (
    <Dialog open={open} onOpenChange={pending ? undefined : onOpenChange}>
      <DialogContent className="gap-6 sm:max-w-lg">
        <DialogHeader className="gap-3">
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="text-destructive-text size-5" />
            {role ? t("title", { name: role.displayName }) : t("titleFallback")}
          </DialogTitle>
          <DialogDescription>
            {impact
              ? t("impact", { players: impact.players, childRoles: impact.childRoles, tracks: impact.tracks })
              : t("impactPending")}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Label>{t("destination")}</Label>
          <Select value={replacementRoleId} onValueChange={setReplacementRoleId}>
            <SelectTrigger aria-label={t("destinationLabel")} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{t("removeAccess")}</SelectItem>
              {roles
                .filter((candidate) => candidate.id !== role?.id)
                .map((candidate) => (
                  <SelectItem key={candidate.id} value={candidate.id}>
                    {candidate.displayName}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        <DialogFooter className="pt-2">
          <Button type="button" variant="secondary" disabled={pending} onClick={() => onOpenChange(false)}>
            {t("cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={pending}
            onClick={() => onConfirm(replacementRoleId === "none" ? null : replacementRoleId)}
          >
            {pending ? t("pending") : t("confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
