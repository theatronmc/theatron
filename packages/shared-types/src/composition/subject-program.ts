import type { FlowPortSpec } from "../flow";
import type { CharacterPageBody, CharacterPageEdge } from "./character-page";
import type { PageTrigger } from "./page-triggers";

export interface SubjectTriggerIssue {
  rule: "config" | "unbound" | "count";
  path: string;
  message: string;
}

/** Trigger cardinality belongs to its subject, never to the page containing it. */
export function validateSubjectTriggers(
  page: CharacterPageBody,
  triggers: readonly PageTrigger[],
): SubjectTriggerIssue[] {
  const nodes = new Map(page.nodes.map((node) => [node.id, node]));
  const table = new Map(triggers.map((trigger) => [trigger.spec.type, trigger]));
  const seen = new Set<string>();
  const issues: SubjectTriggerIssue[] = [];
  for (const [index, node] of page.nodes.entries()) {
    const trigger = table.get(node.nodeType);
    if (!trigger) continue;
    for (const invalid of trigger.configIssues(node.config))
      issues.push({ rule: "config", path: `nodes.${index}.config.${invalid.path}`, message: invalid.message });
    const bindings = page.edges.filter(
      (edge) => edge.target === node.id && edge.targetPort === trigger.subject.input.id,
    );
    const binding = bindings.length === 1 ? bindings[0] : undefined;
    const subject = binding && nodes.get(binding.source);
    if (
      !binding ||
      binding.sourcePort !== trigger.subject.input.id ||
      !subject ||
      !trigger.subject.families.includes(subject.nodeType)
    ) {
      // Name the trigger and its character, as the page rules do (`pageTriggerIssues`): authors fix what they can read.
      issues.push({
        rule: "unbound",
        path: `nodes.${index}`,
        message: `The «${trigger.spec.label}» trigger must receive ${trigger.subject.owner}.`,
      });
      continue;
    }
    const identity = `${subject.id}\u0000${node.nodeType}`;
    if (seen.has(identity))
      issues.push({
        rule: "count",
        path: `nodes.${index}`,
        message: `The subject already has a «${trigger.spec.label}» trigger.`,
      });
    seen.add(identity);
  }
  return issues;
}

/**
 * A module's executable contribution for one explicit subject. Follow execution from that subject's
 * triggers, then collect incoming data/condition dependencies. Dependency nodes never activate
 * unrelated execution branches. The source document and its ordering remain unchanged.
 */
export function subjectProgramPage(
  page: CharacterPageBody,
  subjectNodeId: string,
  triggers: readonly PageTrigger[],
  ports: (nodeType: string) => readonly FlowPortSpec[],
): CharacterPageBody | null {
  const nodes = new Map(page.nodes.map((node) => [node.id, node]));
  const triggerByType = new Map(triggers.map((trigger) => [trigger.spec.type, trigger]));
  const roots = page.edges.flatMap((edge) => {
    if (edge.source !== subjectNodeId) return [];
    const target = nodes.get(edge.target);
    const trigger = target && triggerByType.get(target.nodeType);
    return trigger && edge.targetPort === trigger.subject.input.id ? [edge.target] : [];
  });
  return roots.length ? rootedProgramPage(page, roots, ports) : null;
}

/** Execution reachability and incoming data dependencies for a module's explicit root nodes. */
export function rootedProgramPage(
  page: CharacterPageBody,
  roots: readonly string[],
  ports: (nodeType: string) => readonly FlowPortSpec[],
): CharacterPageBody {
  const nodes = new Map(page.nodes.map((node) => [node.id, node]));
  const incoming = new Map<string, CharacterPageEdge[]>();
  const outgoing = new Map<string, CharacterPageEdge[]>();
  for (const edge of page.edges) {
    incoming.set(edge.target, [...(incoming.get(edge.target) ?? []), edge]);
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge]);
  }
  const execution = (edge: CharacterPageEdge): boolean => {
    const source = nodes.get(edge.source);
    if (!source) return false;
    const portId = edge.sourcePort ?? "out";
    const port = ports(source.nodeType).find((entry) => entry.id === portId && entry.direction === "output");
    // Historical condition sockets are removed by the coordinated authoring conversion.
    if (!port && portId === "condition" && source.nodeType.startsWith("condition.")) return false;
    return port?.kind === "execution";
  };
  const active = new Set<string>();
  const queue = [...roots];
  for (let index = 0; index < queue.length; index++) {
    const id = queue.at(index);
    if (id === undefined || active.has(id)) continue;
    active.add(id);
    for (const edge of outgoing.get(id) ?? []) if (execution(edge)) queue.push(edge.target);
  }
  const included = new Set(active);
  const dependencies = [...active];
  for (let index = 0; index < dependencies.length; index++) {
    const dependency = dependencies.at(index);
    if (dependency === undefined) continue;
    for (const edge of incoming.get(dependency) ?? []) {
      if (execution(edge) || included.has(edge.source)) continue;
      included.add(edge.source);
      dependencies.push(edge.source);
    }
  }
  return {
    ...page,
    nodes: page.nodes.filter((node) => included.has(node.id)),
    edges: page.edges.filter(
      (edge) => included.has(edge.source) && included.has(edge.target) && (!execution(edge) || active.has(edge.source)),
    ),
  };
}
