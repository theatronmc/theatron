import { useTranslations } from "next-intl";
import { InspectorSelect } from "@/features/studio-flow/components/flow/inspector-select";
import type { FlowDestinationOption } from "@/features/studio-flow/components/flow/scoped/scoped-flow-model";

export function TeleportFields({
  config,
  destinations,
  onChange,
}: {
  config: Record<string, unknown>;
  destinations: FlowDestinationOption[];
  onChange: (config: Record<string, unknown>) => void;
}) {
  const t = useTranslations("FlowScoped");
  const destination =
    config.destination && typeof config.destination === "object"
      ? (config.destination as Record<string, unknown>)
      : { kind: "event-player" };
  const target = String(destination.kind ?? "event-player");
  return (
    <div className="space-y-4">
      <InspectorSelect
        label={t("fields.playerDestination")}
        value={target}
        options={[
          {
            value: "event-player",
            label: t("fields.destinationEventPlayer"),
          },
          { value: "world-point", label: t("fields.worldPoint") },
          { value: "spawn", label: t("fields.spawn") },
        ]}
        onChange={(kind) =>
          onChange({
            ...config,
            destination:
              kind === "world-point"
                ? { kind, pointKey: "" }
                : kind === "spawn"
                  ? { kind, spawnKey: "" }
                  : { kind },
          })
        }
      />
      {target === "world-point" ? (
        <DestinationSelect
          label={t("fields.worldPoint")}
          emptyLabel={t("fields.noWorldPoints")}
          options={destinations.filter(
            (option) => option.kind === "world-point",
          )}
          value={String(destination.pointKey ?? "")}
          onChange={(pointKey) =>
            onChange({
              ...config,
              destination: { kind: "world-point", pointKey },
            })
          }
        />
      ) : target === "spawn" ? (
        <DestinationSelect
          label={t("fields.spawn")}
          emptyLabel={t("fields.noSpawns")}
          options={destinations.filter((option) => option.kind === "spawn")}
          value={String(destination.spawnKey ?? "")}
          onChange={(spawnKey) =>
            onChange({ ...config, destination: { kind: "spawn", spawnKey } })
          }
        />
      ) : null}
    </div>
  );
}

function DestinationSelect({
  label,
  emptyLabel,
  options,
  value,
  onChange,
}: {
  label: string;
  emptyLabel: string;
  options: FlowDestinationOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  if (options.length === 0)
    return (
      <p className="rounded-2xl bg-surface-raised px-3 py-2 text-xs text-muted-foreground">
        {emptyLabel}
      </p>
    );
  return (
    <InspectorSelect
      label={label}
      value={value}
      options={options.map((option) => ({
        value: option.key,
        label: option.label,
      }))}
      onChange={onChange}
    />
  );
}
