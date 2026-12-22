"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Plus, Search, Shield } from "lucide-react";
import type { PermissionRole } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/components/ui/utils";

export function PermissionRoleList({
  roles,
  defaultRoleId,
  selectedRoleId,
  onSelect,
  onCreate,
}: Readonly<{
  roles: PermissionRole[];
  defaultRoleId: string | null;
  selectedRoleId: string | null;
  onSelect: (roleId: string) => void;
  onCreate: () => void;
}>) {
  const t = useTranslations("PermissionRoleList");
  const [search, setSearch] = useState("");
  const visibleRoles = roles.filter((role) =>
    role.displayName.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  );

  return (
    <aside
      data-permission-pane
      className="flex h-[640px] flex-col overflow-hidden rounded-lg bg-surface p-4"
      aria-label={t("title")}
    >
      <div className="flex items-center justify-between gap-3 px-1">
        <div className="flex items-center gap-2">
          <Shield className="text-primary size-4" />
          <h2 className="text-xs font-semibold tracking-[0.14em] uppercase">{t("title")}</h2>
        </div>
        <Button type="button" size="sm" variant="ghost" onClick={onCreate}>
          <Plus /> {t("newRole")}
        </Button>
      </div>

      <div className="relative mt-5">
        <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2" />
        <Input
          aria-label={t("search")}
          placeholder={t("searchPlaceholder")}
          className="pl-11"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      {roles.length === 0 ? (
        <div
          data-slot="permission-list-content"
          className="text-muted-foreground mt-4 flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-sm"
        >
          <Shield className="size-7 opacity-60" />
          <p>{t("empty")}</p>
        </div>
      ) : null}
      {roles.length > 0 && visibleRoles.length === 0 ? (
        <div
          data-slot="permission-list-content"
          className="text-muted-foreground mt-4 flex min-h-0 flex-1 items-center justify-center px-4 text-center text-sm"
        >
          {t("noMatch")}
        </div>
      ) : null}
      {roles.length > 0 && visibleRoles.length > 0 ? (
        <div
          data-slot="permission-list-content"
          className="scroll-fade-y mt-1 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pt-3 pr-1 pb-4 [--scroll-fade-bottom:1rem] [--scroll-fade-top:0.75rem]"
        >
          {visibleRoles.map((role) => {
            const selected = role.id === selectedRoleId;
            return (
              <button
                key={role.id}
                type="button"
                aria-pressed={selected}
                onClick={() => onSelect(role.id)}
                className={cn(
                  "bg-background/35 flex min-h-16 w-full items-center gap-3 rounded-[18px] border border-transparent px-4 text-left transition-colors",
                  "hover:bg-surface-raised focus-visible:border-primary focus-visible:outline-none",
                  selected && "border-primary/70 bg-surface-raised",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className={cn("block truncate font-medium", selected && "text-primary")}>
                    {role.displayName}
                  </span>
                  <span className="text-muted-foreground mt-1 block text-xs">
                    {t("summary", { weight: role.weight ?? "—", count: role.permissions.length })}
                  </span>
                </span>
                {role.id === defaultRoleId && (
                  <span className="bg-overlay text-muted-foreground rounded-full px-2.5 py-1 text-[10px] font-medium tracking-wide uppercase">
                    {t("default")}
                  </span>
                )}
                {selected && (
                  <span className="bg-primary text-primary-foreground flex size-5 shrink-0 items-center justify-center rounded-full">
                    <Check className="size-3" />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ) : null}
    </aside>
  );
}
