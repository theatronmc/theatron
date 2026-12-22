"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useCompositionPlacementPage } from "@/features/authoring-kernel/public";
import { Combobox } from "@/components/ui/combobox";
import { FlowSelect } from "./flow-select";
import { InspectorField } from "./flow-inspector-controls";

function emptyDestinationKey(kind: string): Record<string, string> {
  if (kind === "spawn") return { spawnKey: "" };
  return kind === "world-point" ? { pointKey: "" } : {};
}

export function FlowDestinationSelect({
  value,
  compositionId,
  onChange,
}: Readonly<{
  value: unknown;
  compositionId?: string;
  onChange: (value: unknown) => void;
}>) {
  const t = useTranslations("FlowInspectorDestination");
  const destination = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const kind = String(destination.kind ?? "event-player");
  let picker: ReactNode = null;
  if (kind !== "event-player") {
    picker = compositionId ? (
      <DestinationPicker
        compositionId={compositionId}
        kind={kind === "spawn" ? "spawn" : "world-point"}
        value={String(destination.spawnKey ?? destination.pointKey ?? "")}
        onChange={(key) => onChange({ kind, [kind === "spawn" ? "spawnKey" : "pointKey"]: key })}
      />
    ) : (
      <p role="alert" className="text-destructive-text text-xs">
        {t("openFromServer")}
      </p>
    );
  }
  return (
    <InspectorField label={t("destination")}>
      <FlowSelect
        ariaLabel={t("destination")}
        value={kind}
        options={[
          { value: "event-player", label: t("eventLocation") },
          { value: "world-point", label: t("worldPoint") },
          { value: "spawn", label: t("spawn") },
        ]}
        onValueChange={(next) =>
          onChange({
            kind: next,
            ...emptyDestinationKey(next),
          })
        }
      />
      {picker}
    </InspectorField>
  );
}

function DestinationPicker({
  compositionId,
  kind,
  value,
  onChange,
}: Readonly<{
  compositionId: string;
  kind: "world-point" | "spawn";
  value: string;
  onChange: (key: string) => void;
}>) {
  const t = useTranslations("FlowInspectorDestination");
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const query = useCompositionPlacementPage({
    compositionId,
    kinds: [kind === "spawn" ? "spawn" : "poi"],
    selectedKey: value || undefined,
    search,
    limit: 20,
    enabled: open || !!value,
  });
  const pages = query.data?.pages ?? [];
  const selected = pages.find((page) => page.selectedItem !== undefined)?.selectedItem;
  const entries = [
    ...new Map(
      [...pages.flatMap((page) => page.items), ...(selected ? [selected] : [])].map((item) => [item.key, item]),
    ).values(),
  ];
  const missing =
    !!value && !!query.data && !query.isFetching && !query.isError && !entries.some((item) => item.key === value);
  const options = entries.map((item) => ({ value: item.key, label: item.label }));
  return (
    <div className="space-y-2">
      <Combobox
        ariaLabel={t("place")}
        value={value}
        items={
          value && !options.some((item) => item.value === value)
            ? [{ value, label: missing ? t("unavailable") : t("loading") }, ...options]
            : options
        }
        onValueChange={onChange}
        placeholder={t("choosePlace")}
        searchPlaceholder={t("searchPlaces")}
        emptyMessage={t("noDestinations")}
        onOpenChange={setOpen}
        onSearchChange={setSearch}
        debounceMs={300}
        loading={query.isFetching && !query.isFetchingNextPage}
        hasNextPage={!!query.hasNextPage}
        loadingNextPage={query.isFetchingNextPage}
        onLoadMore={() => void query.fetchNextPage()}
        errorMessage={query.isError ? t("loadFailed") : undefined}
        onRetry={() => void query.refetch()}
      />
      {missing || !value ? (
        <p role="alert" className="text-destructive-text text-xs">
          {t("chooseBeforePublishing")}
        </p>
      ) : null}
    </div>
  );
}
