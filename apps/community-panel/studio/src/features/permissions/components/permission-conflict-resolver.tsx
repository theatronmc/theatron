"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { PermissionRole } from "@apeyron-engineering/shared-types";
import { AlertTriangle, Check, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/utils";

type ConflictT = ReturnType<typeof useTranslations<"PermissionConflicts">>;
type ConflictChoice = "draft" | "provider";
type Conflict = Record<string, unknown>;
type ValueRecord = Record<string, unknown>;

export function PermissionConflictResolver({
  conflicts,
  roles,
  dirty,
  onResolve,
}: Readonly<{
  conflicts: Conflict[];
  roles: PermissionRole[];
  dirty: boolean;
  onResolve: (kind: string, id: string, choice: ConflictChoice) => void;
}>) {
  const t = useTranslations("PermissionConflicts");
  const roleNames = new Map(roles.map((role) => [role.id, role.displayName]));

  return (
    <section className="rounded-[28px] bg-surface p-5 sm:p-7">
      <div className="flex gap-3">
        <AlertTriangle className="text-destructive-text size-5 shrink-0" />
        <div>
          <h2 className="font-semibold">{t("title")}</h2>
          <p className="text-muted-foreground mt-1 text-sm">{t("summary", { count: conflicts.length })}</p>
        </div>
      </div>

      <div className="mt-5 grid gap-4">
        {conflicts.map((conflict) => {
          const kind = String(conflict.kind);
          const id = String(conflict.id);
          return (
            <PermissionConflictCard
              key={`${kind}:${id}`}
              conflict={conflict}
              roleNames={roleNames}
              dirty={dirty}
              onResolve={(choice) => onResolve(kind, id, choice)}
            />
          );
        })}
      </div>
    </section>
  );
}

function PermissionConflictCard({
  conflict,
  roleNames,
  dirty,
  onResolve,
}: Readonly<{
  conflict: Conflict;
  roleNames: Map<string, string>;
  dirty: boolean;
  onResolve: (choice: ConflictChoice) => void;
}>) {
  const t = useTranslations("PermissionConflicts");
  const [choice, setChoice] = useState<ConflictChoice | null>(null);
  const kind = String(conflict.kind);
  const name = conflictName(kind, String(conflict.id), conflict.draft, conflict.provider, roleNames, t);
  const fields = conflictFields(kind, conflict.baseline, conflict.draft, conflict.provider, roleNames, t);
  let heading = t("defaultChanged");
  if (kind === "role") heading = t("roleChanged", { name });
  else if (kind === "track") heading = t("trackChanged", { name });

  return (
    <article className="rounded-lg bg-surface-raised p-4 sm:p-5">
      <div>
        <h3 className="text-base font-semibold">{heading}</h3>
        <p className="text-muted-foreground mt-1 text-sm">{t("compare")}</p>
      </div>

      <div className="mt-5">
        <div className="hidden grid-cols-[minmax(8rem,0.55fr)_1fr_1fr] gap-3 px-4 pb-2 text-xs font-medium sm:grid">
          <span>{t("field")}</span>
          <span>{t("yourDraft")}</span>
          <span>{t("serverVersion")}</span>
        </div>
        <div className="grid gap-2">
          {fields.map((field) => (
            <div
              key={field.key}
              className="grid gap-3 rounded-sm bg-background/35 p-3 sm:grid-cols-[minmax(8rem,0.55fr)_1fr_1fr] sm:items-stretch"
            >
              <p className="px-1 py-3 text-sm font-medium">{field.label}</p>
              <ConflictValue
                mobileTitle={t("yourDraft")}
                value={field.draft}
                baseline={field.baseline}
                format={field.format}
              />
              <ConflictValue
                mobileTitle={t("serverVersion")}
                value={field.provider}
                baseline={field.baseline}
                format={field.format}
              />
            </div>
          ))}
        </div>
      </div>

      <div className="mt-5 grid gap-3 md:grid-cols-2" role="radiogroup" aria-label={t("resolveFor", { name })}>
        <ChoiceCard
          selected={choice === "draft"}
          title={t("keepDraft")}
          description={t("keepDraftHint")}
          onClick={() => setChoice("draft")}
        />
        <ChoiceCard
          selected={choice === "provider"}
          title={t("importServer")}
          description={t("importServerHint")}
          onClick={() => setChoice("provider")}
        />
      </div>

      <div className="mt-5 flex justify-end">
        <Button
          type="button"
          disabled={dirty || choice === null}
          title={dirty ? t("saveFirst") : undefined}
          onClick={() => choice && onResolve(choice)}
        >
          {t("resolve")}
        </Button>
      </div>
    </article>
  );
}

function ChoiceCard({
  selected,
  title,
  description,
  onClick,
}: Readonly<{
  selected: boolean;
  title: string;
  description: string;
  onClick: () => void;
}>) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      className={cn(
        "flex min-h-24 items-start gap-3 rounded-md bg-background/35 p-4 text-left transition-colors",
        selected ? "bg-primary/12" : "hover:bg-overlay/50",
      )}
      onClick={onClick}
    >
      <span
        className={cn(
          "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full",
          selected ? "bg-primary text-primary-foreground" : "bg-surface-raised",
        )}
      >
        {selected && <Check className="size-3.5" />}
      </span>
      <span>
        <span className="block text-sm font-medium">{title}</span>
        <span className="text-muted-foreground mt-1 block text-xs leading-relaxed">{description}</span>
      </span>
    </button>
  );
}

type FieldFormat = "text" | "weight" | "permissions" | "roles" | "meta";
type ConflictField = {
  key: string;
  label: string;
  baseline: unknown;
  draft: unknown;
  provider: unknown;
  format: FieldFormat;
};

function conflictFields(
  kind: string,
  baselineValue: unknown,
  draftValue: unknown,
  providerValue: unknown,
  roleNames: Map<string, string>,
  t: ConflictT,
): ConflictField[] {
  if (kind === "default-role") {
    return [
      {
        key: "defaultRole",
        label: t("fieldDefaultRole"),
        baseline: roleName(baselineValue, roleNames, t),
        draft: roleName(draftValue, roleNames, t),
        provider: roleName(providerValue, roleNames, t),
        format: "text",
      },
    ];
  }

  const baseline = record(baselineValue);
  const draft = record(draftValue);
  const provider = record(providerValue);

  const definitions =
    kind === "track"
      ? [
          { key: "displayName", label: t("fieldName"), format: "text" as const },
          { key: "roleIds", label: t("fieldRoles"), format: "roles" as const },
        ]
      : [
          { key: "displayName", label: t("fieldName"), format: "text" as const },
          { key: "weight", label: t("fieldWeight"), format: "weight" as const },
          { key: "permissions", label: t("fieldPermissions"), format: "permissions" as const },
          { key: "parents", label: t("fieldInherits"), format: "roles" as const },
          { key: "prefixes", label: t("fieldPrefixes"), format: "meta" as const },
          { key: "suffixes", label: t("fieldSuffixes"), format: "meta" as const },
        ];

  return definitions
    .map((definition) => ({
      ...definition,
      baseline: fieldValue(baseline, definition.key, definition.format, roleNames, t),
      draft: fieldValue(draft, definition.key, definition.format, roleNames, t),
      provider: fieldValue(provider, definition.key, definition.format, roleNames, t),
    }))
    .filter((field) => !same(field.draft, field.provider));
}

function ConflictValue({
  mobileTitle,
  value,
  baseline,
  format,
}: Readonly<{
  mobileTitle: string;
  value: unknown;
  baseline: unknown;
  format: FieldFormat;
}>) {
  const list = Array.isArray(value) ? value.map(String) : null;
  const baselineList = Array.isArray(baseline) ? baseline.map(String) : [];
  const removed = list ? baselineList.filter((item) => !list.includes(item)) : [];

  return (
    <div className="min-w-0 rounded-[16px] bg-surface px-3 py-3">
      <p className="text-muted-foreground mb-2 text-[11px] font-medium sm:hidden">{mobileTitle}</p>
      {list ? (
        <div className="flex flex-wrap gap-1.5">
          {list.map((item) => {
            const added = !baselineList.includes(item);
            return (
              <span
                key={item}
                className={cn(
                  "inline-flex min-w-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs",
                  added ? "bg-primary/12 text-primary" : "bg-surface-raised text-foreground",
                )}
              >
                {added && <Plus className="size-3" />}
                <span className="break-all">{item}</span>
              </span>
            );
          })}
          {removed.map((item) => (
            <span
              key={`removed:${item}`}
              className="text-destructive-text inline-flex min-w-0 items-center gap-1 rounded-full bg-destructive/10 px-2.5 py-1 text-xs line-through"
            >
              <Minus className="size-3" />
              <span className="break-all">{item}</span>
            </span>
          ))}
          {list.length === 0 && removed.length === 0 && <EmptyValue />}
        </div>
      ) : (
        <ScalarValue value={value} baseline={baseline} format={format} />
      )}
    </div>
  );
}

function ScalarValue({
  value,
  baseline,
  format,
}: Readonly<{ value: unknown; baseline: unknown; format: FieldFormat }>) {
  const t = useTranslations("PermissionConflicts");
  const current = displayScalar(value, format, t);
  const previous = displayScalar(baseline, format, t);
  const changed = !same(value, baseline);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
      {changed && baseline !== null && baseline !== undefined && (
        <span className="text-muted-foreground line-through">{previous}</span>
      )}
      {changed && (
        <span className={value === null || value === undefined ? "text-destructive-text" : "text-primary"}>
          {value === null || value === undefined ? t("removed") : current}
        </span>
      )}
      {!changed && <span>{current}</span>}
    </div>
  );
}

function EmptyValue() {
  const t = useTranslations("PermissionConflicts");
  return <span className="text-muted-foreground text-sm">{t("none")}</span>;
}

function fieldValue(
  value: ValueRecord | null,
  key: string,
  format: FieldFormat,
  roleNames: Map<string, string>,
  t: ConflictT,
): unknown {
  if (!value) return null;
  const field = value[key];
  if (!Array.isArray(field)) return field ?? null;
  if (format === "permissions") {
    return records(field).map(
      (item) =>
        `${item.value === false ? t("deny") : t("allow")} · ${String(item.node ?? item.key ?? t("permission"))}`,
    );
  }
  if (format === "roles") {
    return field.map((item) => {
      if (typeof item === "string") return roleNames.get(item) ?? t("role");
      const parent = record(item);
      const id = String(parent?.roleId ?? parent?.group ?? "");
      return roleNames.get(id) ?? t("role");
    });
  }
  if (format === "meta") {
    return records(field).map((item) => {
      const style = record(item.style);
      return String(style?.text ?? item.value ?? t("value"));
    });
  }
  return field;
}

function conflictName(
  kind: string,
  id: string,
  draftValue: unknown,
  providerValue: unknown,
  roleNames: Map<string, string>,
  t: ConflictT,
): string {
  if (kind === "default-role") return roleName(draftValue ?? providerValue, roleNames, t);
  const draft = record(draftValue);
  const provider = record(providerValue);
  const value = [draft, provider].find((candidate) => typeof candidate?.displayName === "string");
  return String(
    value?.displayName ?? (kind === "role" ? roleNames.get(id) : null) ?? (kind === "role" ? t("role") : t("track")),
  );
}

function roleName(value: unknown, roleNames: Map<string, string>, t: ConflictT): string {
  if (value === null || value === undefined) return t("none");
  return roleNames.get(String(value)) ?? t("role");
}

function displayScalar(value: unknown, format: FieldFormat, t: ConflictT): string {
  if (value === null || value === undefined || value === "") return format === "weight" ? t("notSet") : t("none");
  return String(value);
}

function record(value: unknown): ValueRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as ValueRecord) : null;
}

function records(values: unknown[]): ValueRecord[] {
  const found: ValueRecord[] = [];
  for (const value of values) {
    const item = record(value);
    if (item) found.push(item);
  }
  return found;
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
