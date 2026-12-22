"use client";

import { IdCard, MapPinPlus, MapPinned } from "lucide-react";
import { useTranslations } from "next-intl";
import GuardedLink from "@/components/navigation/guarded-link";
import { Button } from "@/components/ui/button";
import { npcPlacementMapPath } from "@/features/authoring-kernel/public";
import { npcPlacementSubject, type FlowPageBody, type FlowPageNode } from "@apeyron-engineering/shared-types";
import { NpcNodePanel, PlacementNodePanel } from "@/features/studio-flow/components/flow/npc-node-panels";

interface CanvasInspectorNpcSectionsProps {
  page: FlowPageBody;
  node: FlowPageNode;
  serverId?: string;
  onChange: (page: FlowPageBody) => boolean;
  npcSheetHref: (npc: FlowPageNode) => string | undefined;
  onAddPlacement: (npcId: string) => void;
}

function patrolMapHref(page: FlowPageBody, npc: FlowPageNode, serverId: string | undefined) {
  const standing = page.nodes.find(
    (node) => node.nodeType === "placement" && npcPlacementSubject(page, node.id)?.id === npc.id,
  );
  return serverId && standing ? npcPlacementMapPath(serverId, page.pageId, standing) : undefined;
}

export function CanvasInspectorNpcSections({
  page,
  node,
  serverId,
  onChange,
  npcSheetHref,
  onAddPlacement,
}: Readonly<CanvasInspectorNpcSectionsProps>) {
  const t = useTranslations("FlowCanvas");
  const sheetHref = node.nodeType === "npc" ? npcSheetHref(node) : undefined;

  return (
    <>
      {node.nodeType === "npc" ? (
        <NpcNodePanel
          key={node.id}
          page={page}
          node={node}
          onChange={onChange}
          patrolMapHref={patrolMapHref(page, node, serverId)}
        />
      ) : null}
      {node.nodeType === "placement" ? (
        <PlacementNodePanel key={node.id} serverId={serverId} page={page} node={node} onChange={onChange} />
      ) : null}
      {node.nodeType === "npc" ? (
        <div className="flex flex-col gap-2">
          {sheetHref ? (
            <Button asChild variant="secondary" className="w-full">
              <GuardedLink href={sheetHref}>
                <IdCard aria-hidden />
                {t("openNpcSheet")}
              </GuardedLink>
            </Button>
          ) : null}
          <Button variant="secondary" className="w-full" onClick={() => onAddPlacement(node.id)}>
            <MapPinPlus aria-hidden />
            {t("addPlacement")}
          </Button>
        </div>
      ) : null}
      {serverId && node.nodeType === "placement" ? (
        <Button asChild variant="secondary" className="w-full">
          <GuardedLink href={npcPlacementMapPath(serverId, page.pageId, node)}>
            <MapPinned aria-hidden />
            {t("openOnMap")}
          </GuardedLink>
        </Button>
      ) : null}
    </>
  );
}
