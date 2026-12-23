"use client";

import { useTranslations } from "next-intl";
import type {
  ExtensionEntryNodeConfig,
  ExtensionEntryNodeInput,
  ExtensionEntryNodePort,
  FlowPageBody,
  FlowPageEdge,
} from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { withInputSource } from "./flow-extension-editing";
import { FlowSelect } from "./flow-select";

const FIXED = "fixed";
const EVENT_PREFIX = "event:";

export interface ExtensionInput {
  port: ExtensionEntryNodePort;
  wires: FlowPageEdge[];
  options: string[];
  source: ExtensionEntryNodeInput | undefined;
}

export function ExtensionInputSource({
  page,
  snapshot,
  input: { port, wires, options, source },
  disabled,
  onConfigure,
}: Readonly<{
  page: FlowPageBody;
  snapshot: ExtensionEntryNodeConfig;
  input: ExtensionInput;
  disabled: boolean;
  onConfigure: (config: Record<string, unknown>, removeWires?: string[]) => void;
}>) {
  const t = useTranslations("FlowExtensionNodes");
  const [wire] = wires;
  const showsLabel = Boolean(wire) || Boolean(source) || !port.literalField;
  const savedEventKey = source?.kind === "event" ? source.key : undefined;
  const eventKeys =
    savedEventKey !== undefined && !options.includes(savedEventKey) ? [...options, savedEventKey] : options;
  return (
    <div data-slot="extension-input-source" className="space-y-2">
      {showsLabel ? <p className="text-sm font-medium">{port.label}</p> : null}
      {wire ? (
        <>
          <p className="text-sm text-muted-foreground">
            {t("connected", {
              node: String(page.nodes.find((entry) => entry.id === wire.source)?.config.label ?? wire.source),
            })}
          </p>
          <Button
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() =>
              onConfigure(
                withInputSource(snapshot, port, null),
                wires.map(({ id }) => id),
              )
            }
          >
            {t("disconnect")}
          </Button>
        </>
      ) : (
        <FlowSelect
          ariaLabel={t("inputSource", { port: port.label })}
          value={source ? `${source.kind}:${source.key}` : FIXED}
          disabled={disabled}
          options={[
            { value: FIXED, label: port.literalField ? t("fixed") : t("noInputSource") },
            ...(source?.kind === "context"
              ? [{ value: `context:${source.key}`, label: t("fromContext", { key: source.key }) }]
              : []),
            ...eventKeys.map((key) => ({
              value: `${EVENT_PREFIX}${key}`,
              label: t("fromEvent", { key }),
              disabled: !options.includes(key),
            })),
          ]}
          onValueChange={(value) => {
            if (value === FIXED) onConfigure(withInputSource(snapshot, port, null));
            else if (value.startsWith(EVENT_PREFIX))
              onConfigure(withInputSource(snapshot, port, { kind: "event", key: value.slice(EVENT_PREFIX.length) }));
          }}
        />
      )}
    </div>
  );
}
