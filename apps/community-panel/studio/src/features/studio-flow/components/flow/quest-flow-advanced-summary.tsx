"use client";
import { useTranslations } from "next-intl";
import Link from "@/components/navigation/guarded-link";
import {
  classifyFlowQuests,
  flowPageNodeSpec,
  isStrictStoryCondition,
  type StoryCondition,
  type ProjectedFlowQuest,
  type QuestFlowAuthoringProjection,
} from "@apeyron-engineering/shared-types";
import { summarizeQuestCondition } from "@/features/studio-flow/components/quests/quest-condition-summary";
import { minecraftItemName } from "@/config/minecraft/minecraft-items";
import { flowBookNodeHref } from "@/features/authoring-kernel/public";
import { FixedActionRecoveryNotice } from "./flow-action-recovery";
import { completionReferenceTargetId, isQuestCompletionReferenceNode } from "./quest-completion-reference";
import { useFlowNodeText } from "./flow-node-text";

export function QuestFlowAdvancedSummary({
  quest,
  projection,
  path,
}: Readonly<{
  quest: ProjectedFlowQuest;
  projection: QuestFlowAuthoringProjection;
  path: string;
}>) {
  const t = useTranslations("FlowInspectorQuest");
  const tConditions = useTranslations("QuestConditions");
  const { kindLabel, portLabel: portText, fieldLabel } = useFlowNodeText();
  const kindOf = (nodeType: string) => kindLabel(nodeType, flowPageNodeSpec(nodeType)?.label ?? nodeType);
  const completionLabel = kindLabel("event.quest-completed", "Quest completed");
  const compatibility =
    quest.compatibility ??
    classifyFlowQuests(projection.pages.map((page) => page.body)).find((entry) => entry.questKey === quest.questKey);
  const graph = quest.summary ?? compatibility?.graph;
  const locations = [
    ...(graph?.nodes ?? []),
    ...projection.pages.flatMap((page) => page.body.nodes.map((node) => ({ pageId: page.body.pageId, node }))),
  ];
  const completionReferences = projection.pages.flatMap((page) =>
    page.body.nodes
      .filter((node) => {
        if (!isQuestCompletionReferenceNode(node)) return false;
        return completionReferenceTargetId(node) === quest.nodeId;
      })
      .map((node) => ({ pageId: page.body.pageId, node })),
  );
  const resourceLabels = new Map(projection.storyResources.map((resource) => [resource.key, resource.label]));
  const label = (nodeId: string) => {
    const node = locations.find((entry) => entry.node.id === nodeId)?.node;
    return String(node?.config.label || (node && kindOf(node.nodeType)) || t("nodeUnavailable"));
  };
  const pageLabel = (pageId: string) =>
    projection.book?.body.pages.find((page) => page.id === pageId)?.label ?? t("page");
  const href = (pageId: string, nodeId: string) =>
    flowBookNodeHref(
      path,
      pageId,
      projection.book?.body.pages.find((page) => page.id === pageId)?.chapterId ?? null,
      nodeId,
    );
  const portLabel = (nodeId: string, portId: string) => {
    const node = locations.find((entry) => entry.node.id === nodeId)?.node;
    const port = node && flowPageNodeSpec(node.nodeType)?.ports.find((entry) => entry.id === portId);
    return port?.label ? portText(port) : portId;
  };
  const configLabel = (key: string) => (t.has(`fields.${key}` as never) ? t(`fields.${key}` as never) : key);
  const isReferenceField = (nodeType: string, field: string) =>
    !!flowPageNodeSpec(nodeType)?.referenceInputs?.some((input) => input.configKey === field);
  const referenceValue = (value: unknown) => {
    const target = typeof value === "string" ? locations.find((entry) => entry.node.id === value) : undefined;
    return target ? (
      <span>
        <Link className="underline" href={href(target.pageId, target.node.id)}>
          {label(target.node.id)}
        </Link>{" "}
        · {pageLabel(target.pageId)}
      </span>
    ) : (
      <span>{value === null ? t("notSelected") : t("referenceUnavailable", { value: String(value) })}</span>
    );
  };
  const textValue = (field: string, value: unknown): string => {
    if (field === "condition" && isStrictStoryCondition(value))
      return summarizeQuestCondition(value as StoryCondition, resourceLabels, tConditions);
    if (field === "itemKey" && typeof value === "string" && value.startsWith("minecraft:"))
      return minecraftItemName(value.slice("minecraft:".length));
    if (field === "mode" && (value === "points" || value === "levels"))
      return value === "points" ? t("experiencePoints") : t("experienceLevels");
    if (typeof value === "string") return resourceLabels.get(value) ?? value;
    return JSON.stringify(value, null, 2);
  };
  return (
    <section aria-label={t("summary")} className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold">{quest.body.title || t("newQuest")}</h2>
        <p className="text-muted-foreground text-sm">{t("advancedReadOnly")}</p>
      </div>
      {compatibility?.reasons.map((reason, index) => (
        <p key={index} className="text-sm">
          {reason.message}
        </p>
      ))}
      <section aria-label={t("completionReferences")} className="bg-primary/10 space-y-3 rounded-[28px] p-5">
        <div>
          <h3 className="font-semibold">{completionLabel}</h3>
          <p className="text-muted-foreground mt-1 text-sm">{t("completionReferencesHelp")}</p>
        </div>
        {completionReferences.length ? (
          <ul className="space-y-2 text-sm">
            {completionReferences.map(({ pageId, node }) => {
              const targetId = completionReferenceTargetId(node);
              const target = locations.find((entry) => entry.node.id === targetId);
              const targetLabel = target ? label(target.node.id) : undefined;
              return (
                <li key={`${pageId}:${node.id}`} data-completion-reference="true">
                  <Link className="underline" href={href(pageId, node.id)}>
                    {String(node.config.label || completionLabel)}
                  </Link>{" "}
                  ·{" "}
                  {target ? (
                    <>
                      <span>{t("completedQuest")} </span>
                      <Link className="underline" href={href(target.pageId, target.node.id)}>
                        {targetLabel || t("quest")}
                      </Link>
                    </>
                  ) : (
                    <span>{t("completedQuestNotSelected")}</span>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">{t("noCompletionReferences")}</p>
        )}
      </section>
      <section aria-label={t("questNodes")} className="space-y-3">
        <h3 className="font-semibold">{t("lifecycle")}</h3>
        {graph?.nodes.map(({ pageId, node }) => (
          <article key={node.id} className="bg-surface-raised/55 space-y-2 rounded-md p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="font-medium">{label(node.id)}</h4>
                <p className="text-muted-foreground text-xs">
                  {kindOf(node.nodeType)} · {pageLabel(pageId)}
                </p>
              </div>
              <Link className="text-sm underline" href={href(pageId, node.id)}>
                {t("openNodeInFlow")}
              </Link>
            </div>
            <dl className="space-y-1 text-sm">
              {Object.entries(node.config)
                .filter(([key]) => !["label", "key", "questKey", "publicAlias"].includes(key))
                .map(([key, value]) => (
                  <div key={key}>
                    <dt className="font-medium">
                      {(() => {
                        const input = flowPageNodeSpec(node.nodeType)?.referenceInputs?.find(
                          (entry) => entry.configKey === key,
                        );
                        return input ? fieldLabel(input.label) : configLabel(key);
                      })()}
                    </dt>
                    <dd className="whitespace-pre-wrap break-words">
                      {isReferenceField(node.nodeType, key) ? referenceValue(value) : textValue(key, value)}
                    </dd>
                  </div>
                ))}
            </dl>
            <FixedActionRecoveryNotice nodeType={node.nodeType} />
          </article>
        ))}
      </section>
      <section aria-label={t("connectionsSection")} className="space-y-2">
        <h3 className="font-semibold">{t("connections")}</h3>
        {graph?.edges.length ? (
          <ul className="space-y-2 text-sm">
            {graph.edges.map(({ pageId, edge }) => (
              <li key={`${pageId}:${edge.id}`}>
                <Link className="underline" href={href(pageId, edge.source)}>
                  {label(edge.source)}
                </Link>{" "}
                · {portLabel(edge.source, edge.sourcePort)} →{" "}
                <Link className="underline" href={href(pageId, edge.target)}>
                  {label(edge.target)}
                </Link>{" "}
                · {portLabel(edge.target, edge.targetPort)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">{t("noConnections")}</p>
        )}
      </section>
    </section>
  );
}
