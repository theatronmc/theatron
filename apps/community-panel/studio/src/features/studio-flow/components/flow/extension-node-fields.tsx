"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  extensionEntryNodeConfig,
  isExtensionDataInput,
  type FlowPageBody,
  type FlowPageExtensionCatalogItem,
  type FlowPageNode,
} from "@apeyron-engineering/shared-types";
import { NodeSettings } from "./extension-settings/node-settings";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { eventValueOptions, updateEntryNode, withInputSource } from "./flow-extension-editing";
import { FlowSelect } from "./flow-select";

export function ExtensionNodeFields({
  serverId,
  page,
  node,
  item,
  pending,
  failed,
  retry,
  disabled,
  onChange,
}: {
  serverId: string;
  page: FlowPageBody;
  node: FlowPageNode;
  item?: FlowPageExtensionCatalogItem;
  pending: boolean;
  failed: boolean;
  retry: () => void;
  disabled: boolean;
  onChange: (page: FlowPageBody) => boolean;
}) {
  const t = useTranslations("FlowExtensionNodes");
  const [confirmUpdate, setConfirmUpdate] = useState(false);
  const snapshot = extensionEntryNodeConfig(node.config);
  if (!snapshot) return <p role="alert">{t("invalid")}</p>;

  if (pending) return <p role="status">{t("loading")}</p>;
  if (failed)
    return (
      <>
        <p role="alert">{t("failed")}</p>
        <Button variant="outline" onClick={retry}>
          {t("retry")}
        </Button>
      </>
    );
  if (!item) return <p role="status">{t("gone")}</p>;

  const changed =
    snapshot.entrySha256 !== item.entrySha256 || snapshot.revision !== item.revision || snapshot.origin !== item.origin;
  const incoming = page.edges.filter((edge) => edge.target === node.id);
  const inputs = snapshot.ports.filter(isExtensionDataInput).map((port) => ({
    port,
    wires: incoming.filter((edge) => edge.targetPort === port.id),
    options: eventValueOptions(page, node.id, port),
    source: snapshot.inputs?.[port.id],
  }));
  const hidden = new Set(
    inputs.filter(({ wires, source }) => wires.length || source).map(({ port }) => port.literalField),
  );
  const root = item.configuration.root;
  const settings = {
    configuration: {
      ...item.configuration,
      nodes: item.configuration.nodes.map((schema) =>
        schema.id === root && schema.kind === "object"
          ? { ...schema, fields: schema.fields.filter((field) => !hidden.has(field.key)) }
          : schema,
      ),
    },
    presentation: {
      ...item.presentation,
      controls: item.presentation.controls.filter((control) => control.schema !== root || !hidden.has(control.field)),
    },
  };
  const configure = (config: Record<string, unknown>, removeWires: string[] = []) =>
    onChange({
      ...page,
      nodes: page.nodes.map((entry) => (entry.id === node.id ? { ...entry, config } : entry)),
      edges: page.edges.filter((edge) => !removeWires.includes(edge.id)),
    });

  const requestUpdate = () => {
    const update = updateEntryNode(page, node.id, item);
    if (!update) return;
    if (update.lostWires.length) setConfirmUpdate(true);
    else onChange(update.body);
  };
  return (
    <section className="space-y-4">
      {changed ? (
        <div className="space-y-2" role="status">
          <p className="text-sm">{t("updateAvailable")}</p>
          <Button variant="outline" size="sm" disabled={disabled} onClick={requestUpdate}>
            {t("update")}
          </Button>
        </div>
      ) : null}
      <NodeSettings
        serverId={serverId}
        entry={settings}
        value={snapshot.configuration}
        disabled={disabled || changed}
        onChange={(configuration) => configure({ ...snapshot, configuration })}
      />
      {inputs.map(({ port, wires, options, source }) => {
        if (!wires.length && !source && !options.length) return null;
        const eventKeys = source && !options.includes(source.key) ? [...options, source.key] : options;
        return (
          <div key={port.id} className="space-y-2">
            <p className="text-sm font-medium">{port.label}</p>
            {wires.length ? (
              <>
                <p className="text-sm text-muted-foreground">
                  {t("connected", {
                    node: String(
                      page.nodes.find((entry) => entry.id === wires[0].source)?.config.label ?? wires[0].source,
                    ),
                  })}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={disabled || changed}
                  onClick={() =>
                    configure(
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
                value={source ? `event:${source.key}` : "fixed"}
                disabled={disabled || changed}
                options={[
                  { value: "fixed", label: t("fixed") },
                  ...eventKeys.map((key) => ({ value: `event:${key}`, label: t("fromEvent", { key }) })),
                ]}
                onValueChange={(value) =>
                  configure(
                    withInputSource(snapshot, port, value === "fixed" ? null : { kind: "event", key: value.slice(6) }),
                  )
                }
              />
            )}
          </div>
        );
      })}
      {confirmUpdate ? (
        <ConfirmDialog
          open={confirmUpdate}
          title={t("update")}
          description={t("updateDisconnects")}
          confirmLabel={t("update")}
          onOpenChange={setConfirmUpdate}
          onConfirm={() => {
            const update = updateEntryNode(page, node.id, item);
            return update ? onChange(update.body) : false;
          }}
        />
      ) : null}
    </section>
  );
}
