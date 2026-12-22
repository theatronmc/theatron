"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { PermissionRole } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { focusOnMount } from "@/lib/focus-on-mount";
import { PermissionWeightField } from "./permission-number-field";

export interface NewRoleFormValue {
  displayName: string;
  weight: string;
  parentRoleId: string;
  makeDefault: boolean;
}

export function NewPermissionRoleForm({
  roles,
  value,
  onChange,
}: Readonly<{
  roles: PermissionRole[];
  value: NewRoleFormValue;
  onChange: (value: NewRoleFormValue) => void;
}>) {
  const t = useTranslations("PermissionCreate");
  return (
    <div className="grid gap-5 py-2">
      <div className="grid gap-2">
        <Label htmlFor="new-role-name">{t("roleName")}</Label>
        <Input
          id="new-role-name"
          value={value.displayName}
          onChange={(event) => onChange({ ...value, displayName: event.target.value })}
          ref={focusOnMount}
        />
      </div>
      <PermissionWeightField
        id="new-role-weight"
        value={value.weight}
        onChange={(weight) => onChange({ ...value, weight })}
      />
      <div className="grid gap-2">
        <Label>{t("inheritsFrom")}</Label>
        <Select
          value={value.parentRoleId || "none"}
          onValueChange={(parentRoleId) =>
            onChange({ ...value, parentRoleId: parentRoleId === "none" ? "" : parentRoleId })
          }
        >
          <SelectTrigger aria-label={t("inheritsFrom")} className="w-full">
            <SelectValue placeholder={t("noRole")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">{t("noRole")}</SelectItem>
            {roles.map((role) => (
              <SelectItem key={role.id} value={role.id}>
                {role.displayName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="bg-background/35 flex items-center justify-between gap-4 rounded-md px-4 py-3">
        <div>
          <Label htmlFor="new-role-default">{t("defaultRole")}</Label>
          <p className="text-muted-foreground mt-1 text-xs">{t("defaultRoleHint")}</p>
        </div>
        <Switch
          id="new-role-default"
          checked={value.makeDefault}
          onCheckedChange={(makeDefault) => onChange({ ...value, makeDefault })}
        />
      </div>
    </div>
  );
}

const EMPTY_ROLE: NewRoleFormValue = {
  displayName: "",
  weight: "",
  parentRoleId: "",
  makeDefault: false,
};

export function NewPermissionRoleDialog({
  open,
  onOpenChange,
  roles,
  onCreate,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roles: PermissionRole[];
  onCreate: (value: NewRoleFormValue) => void;
}>) {
  const t = useTranslations("PermissionCreate");
  const [value, setValue] = useState(EMPTY_ROLE);
  const valid = value.displayName.trim().length > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("newRoleTitle")}</DialogTitle>
          <DialogDescription>{t("newRoleDescription")}</DialogDescription>
        </DialogHeader>
        <NewPermissionRoleForm roles={roles} value={value} onChange={setValue} />
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            {t("cancel")}
          </Button>
          <Button
            type="button"
            disabled={!valid}
            onClick={() => {
              onCreate(value);
              setValue(EMPTY_ROLE);
              onOpenChange(false);
            }}
          >
            {t("createRole")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface NewTrackFormValue {
  displayName: string;
  roleIds: string[];
}

export function NewPermissionTrackForm({
  roles,
  value,
  onChange,
}: Readonly<{
  roles: PermissionRole[];
  value: NewTrackFormValue;
  onChange: (value: NewTrackFormValue) => void;
}>) {
  const t = useTranslations("PermissionCreate");
  return (
    <div className="grid gap-5 py-2">
      <div className="grid gap-2">
        <Label htmlFor="new-track-name">{t("trackName")}</Label>
        <Input
          id="new-track-name"
          value={value.displayName}
          onChange={(event) => onChange({ ...value, displayName: event.target.value })}
          ref={focusOnMount}
        />
      </div>
      <div>
        <Label>{t("promotionOrder")}</Label>
        <p className="text-muted-foreground mt-1 text-xs">{t("promotionOrderHint")}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {roles.map((role) => {
            const position = value.roleIds.indexOf(role.id);
            return (
              <button
                key={role.id}
                type="button"
                aria-pressed={position >= 0}
                onClick={() =>
                  onChange({
                    ...value,
                    roleIds: position >= 0 ? value.roleIds.filter((id) => id !== role.id) : [...value.roleIds, role.id],
                  })
                }
                className="bg-surface-raised aria-pressed:bg-primary aria-pressed:text-primary-foreground rounded-full px-4 py-2 text-sm"
              >
                {position >= 0 ? `${position + 1}. ` : ""}
                {role.displayName}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

const EMPTY_TRACK: NewTrackFormValue = { displayName: "", roleIds: [] };

export function NewPermissionTrackDialog({
  open,
  onOpenChange,
  roles,
  onCreate,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roles: PermissionRole[];
  onCreate: (value: NewTrackFormValue) => void;
}>) {
  const t = useTranslations("PermissionCreate");
  const [value, setValue] = useState(EMPTY_TRACK);
  const valid = value.displayName.trim().length > 0;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("newTrackTitle")}</DialogTitle>
          <DialogDescription>{t("newTrackDescription")}</DialogDescription>
        </DialogHeader>
        <NewPermissionTrackForm roles={roles} value={value} onChange={setValue} />
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            {t("cancel")}
          </Button>
          <Button
            type="button"
            disabled={!valid}
            onClick={() => {
              onCreate(value);
              setValue(EMPTY_TRACK);
              onOpenChange(false);
            }}
          >
            {t("createTrack")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
