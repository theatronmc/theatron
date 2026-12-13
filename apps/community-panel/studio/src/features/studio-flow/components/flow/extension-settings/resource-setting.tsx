"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useDebouncedValue } from "@/hooks/debounce";
import { useResourceCatalog } from "./resource-catalog";
import { settingObject } from "./setting-values";
import type { ResourceName } from "./use-resource-names";

export function ResourceSetting({
  serverId,
  kind,
  value,
  label,
  help,
  disabled,
  name,
  onChange,
}: {
  serverId: string;
  kind: string;
  value: unknown;
  label: string;
  help?: string;
  disabled: boolean;
  name: (kind: string, key: string) => ResourceName;
  onChange: (value: unknown) => void;
}) {
  const t = useTranslations("ExtGraphResource");
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const reference = settingObject(value);
  const selected =
    reference?.kind === kind && typeof reference.key === "string"
      ? name(kind, reference.key)
      : null;
  const absent = value === undefined || value === null;
  const summary = absent
    ? t("noneSelected")
    : !selected
      ? t("unrecognized")
      : {
          loading: t("loadingName"),
          unavailable: t("nameUnavailable"),
          missing: t("missing"),
          found: selected.label,
        }[selected.state];
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="text-sm font-medium [overflow-wrap:anywhere]">
        {label}
      </legend>
      {help && <p className="text-muted-foreground text-sm">{help}</p>}
      <p role="status" className="text-sm [overflow-wrap:anywhere]">
        {summary}
      </p>
      {selected && selected.state !== "found" && (
        <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
          {reference!.key as string}
        </p>
      )}
      <Dialog
        open={open && !disabled}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) {
            setSearch("");
            setCursor(null);
          }
        }}
      >
        <DialogTrigger asChild>
          <Button
            variant="outline"
            disabled={disabled}
            className="h-auto min-h-11 max-w-full whitespace-normal [overflow-wrap:anywhere]"
          >
            {t("choose", { label })}
          </Button>
        </DialogTrigger>
        <DialogContent className="max-h-[85dvh] overflow-y-auto">
          <DialogTitle className="pr-6 [overflow-wrap:anywhere]">
            {t("choose", { label })}
          </DialogTitle>
          <DialogDescription>{t("dialogDescription")}</DialogDescription>
          {open && !disabled && (
            <ResourceChoices
              search={search}
              setSearch={setSearch}
              cursor={cursor}
              setCursor={setCursor}
              serverId={serverId}
              kind={kind}
              selectedKey={selected ? (reference!.key as string) : undefined}
              onSelect={(key) => {
                onChange({ kind, key });
                setOpen(false);
              }}
            />
          )}
          <Button variant="ghost" onClick={() => setOpen(false)}>
            {t("cancel")}
          </Button>
        </DialogContent>
      </Dialog>
    </fieldset>
  );
}

function ResourceChoices({
  search,
  setSearch,
  cursor,
  setCursor,
  serverId,
  kind,
  selectedKey,
  onSelect,
}: {
  serverId: string;
  kind: string;
  search: string;
  setSearch: (value: string) => void;
  cursor: string | null;
  setCursor: (value: string | null) => void;
  selectedKey?: string;
  onSelect: (key: string) => void;
}) {
  const t = useTranslations("ExtGraphResource");
  const term = useDebouncedValue(search, 250);
  const query = useResourceCatalog(serverId, kind, term, cursor, { enabled: term === search });
  return (
    <div className="min-w-0 space-y-3">
      <Input
        aria-label={t("searchLabel")}
        placeholder={t("searchPlaceholder")}
        value={search}
        maxLength={160}
        onChange={(event) => {
          setSearch(event.target.value);
          setCursor(null);
        }}
      />
      {query.isError ? (
        <div role="alert" className="space-y-2 text-sm">
          <p>{t("catalogUnavailable")}</p>
          <Button variant="outline" onClick={() => void query.refetch()}>
            {t("tryAgain")}
          </Button>
        </div>
      ) : query.isPending || term !== search ? (
        <p role="status">{t("loading")}</p>
      ) : (
        <>
          {!query.data.items.length && (
            <p role="status">{t("none")}</p>
          )}
          <ul className="space-y-2" aria-label={t("available")}>
            {query.data.items.map((row) => (
              <li key={row.key}>
                <Button
                  variant="outline"
                  className="h-auto min-h-11 w-full flex-col items-start whitespace-normal text-left [overflow-wrap:anywhere]"
                  aria-pressed={selectedKey === row.key}
                  onClick={() => onSelect(row.key)}
                >
                  <span>{row.label}</span>
                  <span className="text-muted-foreground text-xs font-normal">
                    {row.key}
                  </span>
                </Button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            {cursor && (
              <Button variant="ghost" onClick={() => setCursor(null)}>
                {t("backToStart")}
              </Button>
            )}
            {query.data.nextCursor && (
              <Button
                variant="outline"
                onClick={() => setCursor(query.data.nextCursor)}
              >
                {t("more")}
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
