"use client";

import { useCallback, useMemo, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  ensureScopedFlowStartNodes,
  type ScopedFlow,
  type ScopedFlowOwnerSummary,
} from "@apeyron-engineering/shared-types";
import { useServerActionBarPlacement, useServerSave } from "@/components/navigation/server-save-guard";
import { useAuthoringServer, useServerWorldCatalog } from "@/features/authoring-kernel/public";
import { useModules } from "@/features/studio-flow/api/get-modules";
import { useServerPermissions } from "@/api/server-permissions";
import { useScopedFlowAuthoring } from "@/features/studio-flow/session/use-scoped-flow-authoring";
import {
  pendingStoryResourceInput,
  type PendingStoryResource,
} from "@/features/studio-flow/components/story/story-context-resource-creator";
import { FlowHeader } from "./flow-header";
import { ScopedFlowContent } from "./scoped-flow-content";
import { ScopedRegionBehaviorsPanel } from "./scoped-region-behaviors-panel";
import type { FlowDestinationOption } from "./scoped/scoped-flow-model";
import { causalStudioFlow } from "./studio-flow-contract";
import { useAuthoringNavigation } from "@/hooks/use-authoring-navigation";
import { useRegionBehaviorAuthoring } from "./region-behavior-authoring/use-region-behavior-authoring";
import { routeOwnerHandle } from "./route-owner-handle";
import { canonicalStudioPath } from "@/lib/studio-route-contract";

export function ScopedFlowScreen({
  scope,
  regionSection = "flow",
}: Readonly<{
  scope: "region" | "point-like";
  regionSection?: "flow" | "behaviors";
}>) {
  const t = useTranslations("FlowScoped");
  const { serverId } = useAuthoringServer();
  const params = useParams();
  const searchParams = useSearchParams();
  const ownerHandle = routeOwnerHandle(String(params.regionKey ?? params.pointKey ?? ""));
  const worldKey = searchParams.get("worldKey")?.trim() || "world";
  const worldCatalog = useServerWorldCatalog(serverId);
  const discoveredWorldKeys = useMemo(() => {
    const keys = (worldCatalog.data?.worlds ?? []).map((world) => world.worldKey);
    return keys.includes(worldKey) ? keys : [...keys, worldKey];
  }, [worldCatalog.data?.worlds, worldKey]);
  const [pendingStoryResources, setPendingStoryResources] = useState<PendingStoryResource[]>([]);
  const flowAuthoring = useScopedFlowAuthoring({
    serverId,
    worldKey,
    ownerHandle,
    requestedScope: scope,
    enabled: scope !== "region" || regionSection === "flow",
  });
  const {
    owner,
    flow: savedFlow,
    destinations: destinationCatalog,
    dirty,
    saving,
    loading,
    notFound,
    loadError,
    update: updateFlow,
    save,
    reload,
    storyResources,
  } = flowAuthoring;
  const derivedScope: ScopedFlowOwnerSummary["scope"] = owner?.scope ?? (scope === "point-like" ? "point" : scope);
  const availableStoryResources = useMemo(
    () => [...storyResources, ...pendingStoryResources],
    [pendingStoryResources, storyResources],
  );
  const { data: moduleDescriptors = [] } = useModules();
  const behaviorAuthoring = useRegionBehaviorAuthoring({
    enabled: derivedScope === "region" && regionSection === "behaviors",
    serverId,
    regionHandle: ownerHandle,
    worldKey,
    discoveredWorldCount: discoveredWorldKeys.length,
    descriptors: moduleDescriptors,
  });
  const { state: behaviorState, save: saveBehavior, reload: reloadBehavior } = behaviorAuthoring;
  const permissions = useServerPermissions(serverId);
  const roleOptions = useMemo(
    () =>
      (permissions.data?.draft.roles ?? []).map((role) => ({
        value: role.providerKey,
        label: role.displayName,
        keywords: [role.providerKey],
      })),
    [permissions.data?.draft.roles],
  );
  const showingBehaviors = derivedScope === "region" && regionSection === "behaviors";
  const activeDirty = showingBehaviors
    ? behaviorState.status === "ready" && behaviorState.dirty
    : dirty || pendingStoryResources.length > 0;
  const activeSaving = showingBehaviors ? behaviorState.status === "ready" && behaviorState.saving : saving;
  const saveCurrentUnit = useCallback(async () => {
    if (showingBehaviors) {
      await saveBehavior();
      return;
    }
    await save(pendingStoryResources.map(pendingStoryResourceInput));
    setPendingStoryResources([]);
  }, [pendingStoryResources, save, saveBehavior, showingBehaviors]);
  const reloadCurrentUnit = useCallback(async () => {
    if (showingBehaviors) {
      await reloadBehavior();
      return;
    }
    await reload();
  }, [reload, reloadBehavior, showingBehaviors]);
  useServerActionBarPlacement("top");
  useServerSave({
    publicationScope: "studio:world",
    dirty: activeDirty,
    saving: activeSaving,
    onSave: saveCurrentUnit,
    onConflictReload: reloadCurrentUnit,
  });

  const flow = useMemo(() => {
    if (!owner || !savedFlow) return null;
    return ensureScopedFlowStartNodes(derivedScope, causalStudioFlow(savedFlow));
  }, [derivedScope, owner, savedFlow]);

  const saveFlow = useCallback(
    (next: ScopedFlow) => {
      updateFlow(next);
    },
    [updateFlow],
  );

  const destinations = useMemo<FlowDestinationOption[]>(
    () => destinationCatalog.map((destination) => ({ ...destination })),
    [destinationCatalog],
  );

  const backHref = `${canonicalStudioPath(serverId, "map")}?world=${encodeURIComponent(worldKey)}`;
  const title = owner?.label ?? t(`scope.${derivedScope}.fallbackTitle`);
  const navigation = useAuthoringNavigation();
  const goBack = useCallback(() => navigation.push(backHref), [backHref, navigation]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <FlowHeader title={title} onBack={goBack} />
      {showingBehaviors ? (
        <ScopedRegionBehaviorsPanel authoring={behaviorAuthoring} roleOptions={roleOptions} />
      ) : (
        <ScopedFlowContent
          loading={loading}
          loadError={loadError}
          notFound={notFound}
          owner={owner}
          flow={flow}
          serverId={serverId}
          worldKey={worldKey}
          ownerHandle={ownerHandle}
          derivedScope={derivedScope}
          destinations={destinations}
          storyResources={availableStoryResources}
          onCreateStoryResource={(resource) => setPendingStoryResources((current) => [...current, resource])}
          onChange={saveFlow}
        />
      )}
    </div>
  );
}
