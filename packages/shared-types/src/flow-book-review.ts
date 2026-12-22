import type { CapturedFlowBook } from "./authoring";
import { flowPageNodeSpec } from "./flow";
import type { PublicationChange, PublicationFieldChange } from "./publication-review";
import { canonicalJson } from "./runtime-snapshot";
import { compareCodeUnits } from "./code-unit-order";

type Row = { id: string; label?: string } & Record<string, unknown>;

/** Product diff of navigation plus executable completion content, never of canvas layout. */
export function flowBookReviewChanges(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): PublicationChange[] {
  const previous = before as CapturedFlowBook | null;
  const next = after as CapturedFlowBook | null;
  const pages = changes(
    previous?.pages ?? [],
    next?.pages ?? [],
    "Page",
    (page) => page.label ?? page.id,
    (old, current) => {
      const chapterLabel = (book: CapturedFlowBook | null, page: { chapterId: string | null } | undefined) =>
        page ? (book?.chapters.find((chapter) => chapter.id === page.chapterId)?.label ?? "No Chapter") : null;
      const oldChapter = chapterLabel(previous, old);
      const currentChapter = chapterLabel(next, current);
      const disambiguateChapter = old?.chapterId !== current?.chapterId && oldChapter === currentChapter;
      return fieldList(
        {
          name: old?.label,
          chapter: disambiguateChapter && old?.chapterId ? `${oldChapter} · ${old.chapterId}` : oldChapter,
          order: pageOrder(previous, old),
        },
        {
          name: current?.label,
          chapter:
            disambiguateChapter && current?.chapterId ? `${currentChapter} · ${current.chapterId}` : currentChapter,
          order: pageOrder(next, current),
        },
        { name: "Name", chapter: "Chapter", order: "Order" },
      );
    },
  );
  for (const change of pages) {
    const old = previous?.pages.find((page) => `Page:${page.id}` === change.key);
    const current = next?.pages.find((page) => `Page:${page.id}` === change.key);
    const nodeLabel = (id: unknown, book: CapturedFlowBook | null) => {
      for (const page of book?.pages ?? []) {
        const node = page.nodes.find((node) => node.id === id);
        if (node) return `${String(node.config.label)} · ${page.label}`;
      }
      return String(id);
    };
    const nodes = changes(
      old?.nodes ?? [],
      current?.nodes ?? [],
      "Node",
      (node) => String(node.config.label),
      (a, b) =>
        fieldList(
          {
            ...a?.config,
            nodeType: a ? (flowPageNodeSpec(a.nodeType)?.label ?? a.nodeType) : null,
          },
          {
            ...b?.config,
            nodeType: b ? (flowPageNodeSpec(b.nodeType)?.label ?? b.nodeType) : null,
          },
          {
            nodeType: "Node type",
            label: "Name",
            value: "Value",
            variableKey: "Variable",
            operation: "Operation",
            condition: "Condition",
            command: "Command",
            executeAs: "Run as",
          },
        ),
    );
    const edges = changes(
      old?.edges ?? [],
      current?.edges ?? [],
      "Connection",
      (edge) => `${nodeLabel(edge.source, next ?? previous)} → ${nodeLabel(edge.target, next ?? previous)}`,
      (a, b) =>
        fieldList(
          { ...a },
          { ...b },
          {
            source: "Source node",
            sourcePort: "Output port",
            target: "Target node",
            targetPort: "Input port",
            waitSeconds: "Wait (seconds)",
          },
        ),
    );
    const refs = (page: typeof old, book: CapturedFlowBook | null): Row[] =>
      (page?.nodes ?? []).flatMap((node) =>
        (flowPageNodeSpec(node.nodeType)?.referenceInputs ?? []).flatMap((input) => {
          const value = node.config[input.configKey];
          if (typeof value !== "string" || !value) return [];
          return [
            {
              id: `${node.id}:${input.configKey}`,
              label: `${String(node.config.label)} · ${input.label}`,
              targetNodeId: value,
              target: nodeLabel(value, book),
            },
          ];
        }),
      );
    change.children = [
      ...nodes,
      ...edges,
      ...changes(
        refs(old, previous),
        refs(current, next),
        "Reference",
        (ref) => ref.label ?? ref.id,
        (a, b) =>
          fieldList(a ?? {}, b ?? {}, {
            target: "Target",
            ...(a && b && a.target === b.target && a.targetNodeId !== b.targetNodeId
              ? { targetNodeId: "Node identity" }
              : {}),
          }),
      ),
    ];
  }
  return [
    ...changes(
      (previous?.chapters ?? []).map((row, order) => ({ ...row, order })),
      (next?.chapters ?? []).map((row, order) => ({ ...row, order })),
      "Chapter",
      (row) => row.label,
      (a, b) => fieldList(a ?? {}, b ?? {}, { label: "Name", order: "Order" }),
    ),
    ...pages,
    ...changes(
      (previous?.variables ?? []).map((row) => ({ ...row, id: row.key })),
      (next?.variables ?? []).map((row) => ({ ...row, id: row.key })),
      "Variable",
      (row) => row.id,
      (a, b) =>
        fieldList((a?.body as Record<string, unknown>) ?? {}, (b?.body as Record<string, unknown>) ?? {}, {
          type: "Type",
          scope: "Scope",
          initialValue: "Initial value",
          constraints: "Constraints",
        }),
    ),
    ...completionPlanChanges(previous?.completionPlans ?? [], next?.completionPlans ?? []),
  ];
}

function completionPlanChanges(
  before: NonNullable<CapturedFlowBook["completionPlans"]>,
  after: NonNullable<CapturedFlowBook["completionPlans"]>,
): PublicationChange[] {
  const plans = changes(
    before.map((plan) => ({ ...plan, id: plan.questKey })),
    after.map((plan) => ({ ...plan, id: plan.questKey })),
    "Completion plan",
    (plan) => plan.questKey,
    (old, current) =>
      fieldList(old ?? {}, current ?? {}, {
        planId: "Plan identity",
        schemaVersion: "Plan version",
        requiredCapabilities: "Capabilities",
        entryPoints: "Entry points",
        executionBudget: "Execution budget",
      }),
  );
  for (const change of plans) {
    const old = before.find((plan) => `Completion plan:${plan.questKey}` === change.key);
    const current = after.find((plan) => `Completion plan:${plan.questKey}` === change.key);
    change.children = changes(
      old?.nodes ?? [],
      current?.nodes ?? [],
      "Completion action",
      (node) => `${node.nodeType} · ${node.id}`,
      (a, b) =>
        fieldList(
          {
            ...(a?.config ?? {}),
            nodeType: a?.nodeType ?? null,
            recoveryClass: a?.recoveryClass ?? null,
            requiredCapabilities: a?.requiredCapabilities ?? [],
          },
          {
            ...(b?.config ?? {}),
            nodeType: b?.nodeType ?? null,
            recoveryClass: b?.recoveryClass ?? null,
            requiredCapabilities: b?.requiredCapabilities ?? [],
          },
          {
            nodeType: "Node type",
            key: "Stable key",
            itemKey: "Item",
            mode: "Mode",
            amount: "Amount",
            command: "Command",
            executeAs: "Run as",
            recoveryClass: "Recovery",
            requiredCapabilities: "Capabilities",
            condition: "Condition",
          },
        ),
    );
  }
  return plans;
}

const CHANGE_SUMMARY_VERB = { added: "added", removed: "removed", modified: "changed" } as const;

function changeType(before: unknown, after: unknown): keyof typeof CHANGE_SUMMARY_VERB {
  if (!before) return "added";
  return after ? "modified" : "removed";
}

function pageOrder(book: CapturedFlowBook | null, page: { id: string } | undefined): number | null {
  return page && book ? book.pages.findIndex((candidate) => candidate.id === page.id) + 1 : null;
}

function changes<T extends { id: string }>(
  before: T[],
  after: T[],
  category: string,
  label: (row: T) => string,
  fields: (before: T | undefined, after: T | undefined) => PublicationFieldChange[],
): PublicationChange[] {
  const previous = new Map(before.map((row) => [row.id, row]));
  const next = new Map(after.map((row) => [row.id, row]));
  return [...new Set([...previous.keys(), ...next.keys()])].sort(compareCodeUnits).flatMap((key) => {
    const a = previous.get(key);
    const b = next.get(key);
    const row = b ?? a;
    if (!row) return [];
    const details = fields(a, b);
    if (a && b && canonicalJson(a) === canonicalJson(b) && details.length === 0) return [];
    const type = changeType(a, b);
    return [
      {
        key: `${category}:${key}`,
        category,
        label: label(row),
        type,
        summary: `${category} ${CHANGE_SUMMARY_VERB[type]}`,
        fields: details,
      },
    ];
  });
}

function fieldList(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  labels: Record<string, string>,
): PublicationFieldChange[] {
  return Object.entries(labels).flatMap(([field, label]) =>
    canonicalJson(before[field] ?? null) === canonicalJson(after[field] ?? null)
      ? []
      : [
          {
            field,
            label,
            before: describe(before[field]),
            after: describe(after[field]),
          },
        ],
  );
}
function describe(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map(describe).join(", ");
  if (typeof value === "object")
    return Object.entries(value)
      .map(([key, child]) => `${key}: ${describe(child)}`)
      .join(" · ");
  return String(value);
}
