"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  extensionEntryNodeConfig,
  isExtensionDataInput,
  type ExtensionEntryNodeConfig,
  type FlowPageBody,
  type FlowPageExtensionCatalogItem,
  type FlowPageNode,
} from "@apeyron-engineering/shared-types";
import { NodeSettings } from "./extension-settings/node-settings";
import { SavedSetting } from "./extension-settings/saved-setting";
import { ExtensionInputSource } from "./extension-input-source";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { eventValueOptions, matchesEntryPin, updateEntryNode, type EntryUpdate } from "./flow-extension-editing";

function SavedEntry({ snapshot, reason }: Readonly<{ snapshot: ExtensionEntryNodeConfig; reason: string }>) {
  return (
    <>
      <SavedSetting path="settings" value={snapshot.configuration} reason={reason} />
      {snapshot.inputs ? <SavedSetting path="inputs" value={snapshot.inputs} reason={reason} /> : null}
    </>
  );
}

export function entryUpdateLosses(
  update: Pick<EntryUpdate, "lostWires" | "disconnected" | "removed">,
  t: ReturnType<typeof useTranslations<"FlowExtensionNodes">>,
): string[] {
  return [
    ...(update.lostWires.length
      ? [t("updateDisconnects", { count: update.lostWires.length, ports: update.disconnected.join(", ") })]
      : []),
    ...(update.removed.length ? [t("updateRemovesFields", { fields: update.removed.join(", ") })] : []),
  ];
}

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
}: Readonly<{
  serverId: string;
  page: FlowPageBody;
  node: FlowPageNode;
  item?: FlowPageExtensionCatalogItem;
  pending: boolean;
  failed: boolean;
  retry: () => void;
  disabled: boolean;
  onChange: (page: FlowPageBody) => boolean;
}>) {
  const t = useTranslations("FlowExtensionNodes");
  const [confirmUpdate, setConfirmUpdate] = useState(false);
  const snapshot = extensionEntryNodeConfig(node.config);
  if (!snapshot) return <SavedSetting path="config" value={node.config} reason={t("invalid")} />;

  if (pending) return <p role="status">{t("loading")}</p>;
  if (failed)
    return (
      <section className="space-y-4">
        <SavedEntry snapshot={snapshot} reason={t("failed")} />
        <Button variant="outline" onClick={retry}>
          {t("retry")}
        </Button>
      </section>
    );
  if (!item)
    return (
      <section className="space-y-4">
        <SavedEntry snapshot={snapshot} reason={t("gone")} />
      </section>
    );

  const configure = (config: Record<string, unknown>, removeWires: string[] = []) =>
    onChange({
      ...page,
      nodes: page.nodes.map((entry) => (entry.id === node.id ? { ...entry, config } : entry)),
      edges: page.edges.filter((edge) => !removeWires.includes(edge.id)),
    });

  if (!matchesEntryPin(snapshot, item)) {
    const update = updateEntryNode(page, node.id, item);
    const requestUpdate = () => {
      if (!update) return;
      if (update.lostWires.length || update.removed.length) setConfirmUpdate(true);
      else onChange(update.body);
    };
    return (
      <section className="space-y-4">
        <SavedEntry snapshot={snapshot} reason={t("updateAvailable")} />
        <Button variant="outline" size="sm" disabled={disabled} onClick={requestUpdate}>
          {t("update")}
        </Button>
        {confirmUpdate && update ? (
          <ConfirmDialog
            open={confirmUpdate}
            title={t("update")}
            description={t("updateLosses")}
            consequences={entryUpdateLosses(update, t)}
            confirmLabel={t("update")}
            onOpenChange={setConfirmUpdate}
            onConfirm={() => onChange(update.body)}
          />
        ) : null}
      </section>
    );
  }

  const incoming = page.edges.filter((edge) => edge.target === node.id);
  const sources = snapshot.ports.filter(isExtensionDataInput).flatMap((port) => {
    const input = {
      port,
      wires: incoming.filter((edge) => edge.targetPort === port.id),
      options: eventValueOptions(page, node.id, port),
      source: snapshot.inputs?.[port.id],
    };
    const replacesLiteral = input.wires.length > 0 || Boolean(input.source);
    if (!replacesLiteral && !input.options.length) return [];
    const content = (
      <ExtensionInputSource page={page} snapshot={snapshot} input={input} disabled={disabled} onConfigure={configure} />
    );
    return [{ port, replacesLiteral, content }];
  });
  const rootSources = new Map(
    sources.flatMap(({ port, ...source }) => (port.literalField ? [[port.literalField, source] as const] : [])),
  );

  return (
    <section className="space-y-4">
      <NodeSettings
        serverId={serverId}
        entry={item}
        value={snapshot.configuration}
        disabled={disabled}
        rootSources={rootSources}
        onChange={(configuration) => configure({ ...snapshot, configuration })}
      />
      {sources.map(({ port, content }) => (port.literalField ? null : <div key={port.id}>{content}</div>))}
    </section>
  );
}
