import {
  analyzeStoryCondition,
  storyConditionTypeIssue,
  CONTENT_KIND,
  flowActionConfigValueType,
  flowActionTextFields,
  flowAllowsExternalValues,
  storyTextKeys,
  flowTextReferences,
  isFlowValueRef,
  type AuthoringResourceDiagnostic,
  type PublishCaptureCandidate,
  type ScopedFlowNode,
} from "@apeyron-engineering/shared-types";
import {
  nodePlaceReferences,
  placeReferenceIndex,
  hasPlaceReference,
} from "engine/modules/authoring/domain/node-place-references.ts";
import { storyMutationDiagnostic } from "./story.ts";
import type { FlowSite } from "./scoped-flow-model.ts";

export function scopedFlowReferenceDiagnostic(
  candidate: PublishCaptureCandidate,
  site: FlowSite,
  node: ScopedFlowNode,
): AuthoringResourceDiagnostic | null {
  const dynamic = scopedFlowDynamicReferenceDiagnostic(candidate, site, node);
  if (dynamic) return dynamic;
  const nodePath = site.nodePath(node.id);
  // ADR-0137 / ADR-0083: printing an External Value reads PlaceholderAPI, which the hot-path flows never do.
  if (!flowAllowsExternalValues(site.vocabulary)) {
    const field = flowActionTextFields(node.nodeType).find(
      (name) => storyTextKeys(node.config[name]).externalKeys.length > 0,
    );
    if (field)
      return {
        code: "compile.flow.external-value-hot-path",
        path: `${nodePath}.${field}`,
        message: "External Values are not allowed in movement, Region, point and spawn Flows.",
        details: { ...site.details, nodeId: site.nodeId(node.id) },
      };
  }
  if (
    node.nodeType === "condition.comparison" ||
    node.nodeType === "condition.gate" ||
    node.nodeType === "action.variable-set"
  )
    return scopedFlowStoryReferenceDiagnostic(candidate, site, node, nodePath);
  const references = nodePlaceReferences(node);
  if (!references.length) return null;
  const index = placeReferenceIndex(candidate.composition.placements);
  const reference = references.find((entry) => !hasPlaceReference(index, entry));
  if (!reference) return null;
  return {
    code: "compile.flow.reference-missing",
    path: `${nodePath}.${reference.path}`,
    message: `The Flow target "${reference.key}" does not exist or does not have the required type.`,
    details: {
      ...site.details,
      nodeId: site.nodeId(node.id),
      nodeType: node.nodeType,
      destinationKind: reference.destinationKind,
      key: reference.key,
    },
  };
}

function scopedFlowStoryReferenceDiagnostic(
  candidate: PublishCaptureCandidate,
  site: FlowSite,
  node: ScopedFlowNode,
  nodePath: string,
): AuthoringResourceDiagnostic | null {
  const references = new Set<string>();
  const externalReferences = new Set<string>();
  if (
    (node.nodeType === "condition.comparison" || node.nodeType === "condition.gate") &&
    node.config.condition !== undefined
  ) {
    try {
      const analysis = analyzeStoryCondition(node.config.condition);
      for (const key of analysis.references) references.add(key);
      for (const key of analysis.externalReferences) externalReferences.add(key);
    } catch {
      return null;
    }
  } else if (typeof node.config.variableKey === "string") references.add(node.config.variableKey);
  if (externalReferences.size > 0 && !flowAllowsExternalValues(site.vocabulary))
    return {
      code: "compile.flow.external-value-hot-path",
      path: `${nodePath}.condition`,
      message: "External Values are not allowed in movement, Region, point and spawn Flows.",
      details: { ...site.details, nodeId: site.nodeId(node.id) },
    };
  const externalKey = [...externalReferences].find(
    (key) =>
      !candidate.composition.components.some(
        (component) => component.kind === CONTENT_KIND.EXTERNAL_VALUE && component.key === key,
      ),
  );
  if (externalKey)
    return {
      code: "compile.flow.external-value-missing",
      path: `${nodePath}.condition`,
      message: `The Flow External Value "${externalKey}" does not exist in this Composition.`,
      details: { ...site.details, nodeId: site.nodeId(node.id), nodeType: node.nodeType, externalKey },
    };
  const missingVariableKey = [...references].find(
    (key) =>
      !candidate.composition.components.some(
        (component) => component.kind === CONTENT_KIND.VARIABLE && component.key === key,
      ),
  );
  if (missingVariableKey)
    return {
      code: "compile.flow.variable-missing",
      path: `${nodePath}.variableKey`,
      message: `The Flow variable "${missingVariableKey}" does not exist in this Composition.`,
      details: {
        ...site.details,
        nodeId: site.nodeId(node.id),
        nodeType: node.nodeType,
        variableKey: missingVariableKey,
      },
    };
  if (node.nodeType === "action.variable-set")
    return storyMutationDiagnostic(candidate, node.config, nodePath, "compile.flow.mutation-invalid");
  const variablesByKey = new Map(
    candidate.composition.components
      .filter((component) => component.kind === CONTENT_KIND.VARIABLE)
      .map((component) => [component.key, component.body]),
  );
  const externalsByKey = new Map(
    candidate.composition.components
      .filter((component) => component.kind === CONTENT_KIND.EXTERNAL_VALUE)
      .map((component) => [component.key, component.body]),
  );
  const typeIssue = storyConditionTypeIssue(node.config.condition, variablesByKey, externalsByKey);
  return typeIssue ? { code: "compile.flow.condition-type", path: `${nodePath}.condition`, message: typeIssue } : null;
}

function scopedFlowDynamicReferenceDiagnostic(
  candidate: PublishCaptureCandidate,
  site: FlowSite,
  node: ScopedFlowNode,
): AuthoringResourceDiagnostic | null {
  const textReferenceFields = new Set(["message", "title", "subtitle", "actionbar", "command"]);
  const variables = new Map(
    candidate.composition.components
      .filter((component) => component.kind === CONTENT_KIND.VARIABLE)
      .map((component) => [component.key, component.body]),
  );
  let diagnostic: AuthoringResourceDiagnostic | null = null;
  const pathFor = (path: string) => site.nodePath(node.id) + (path ? "." + path : "");
  const visit = (value: unknown, path: string): void => {
    if (diagnostic) return;
    if (isFlowValueRef(value)) {
      if (value.kind !== "story-variable") return;
      const variable = variables.get(value.variableKey);
      if (!variable) {
        diagnostic = {
          code: "compile.flow.variable-missing",
          path: pathFor(path),
          message: 'The Flow variable "' + value.variableKey + '" does not exist in this Composition.',
          details: {
            ...site.details,
            nodeId: site.nodeId(node.id),
            nodeType: node.nodeType,
            variableKey: value.variableKey,
          },
        };
        return;
      }
      const expected = flowActionConfigValueType(path, node.nodeType);
      if (!scopedStoryVariableTypeCompatible(String(variable.type), expected)) {
        diagnostic = {
          code: "compile.flow.value-type",
          path: pathFor(path),
          message:
            'The Flow variable "' + value.variableKey + '" is not compatible with the dynamic field "' + path + '".',
          details: {
            ...site.details,
            nodeId: site.nodeId(node.id),
            nodeType: node.nodeType,
            variableKey: value.variableKey,
            expected,
            actual: variable.type,
          },
        };
      }
      return;
    }
    if (typeof value === "string" && textReferenceFields.has(path.split(".").at(-1) ?? "")) {
      for (const reference of flowTextReferences(value)) {
        if (!reference.startsWith("variable:")) continue;
        const variableKey = reference.slice("variable:".length);
        if (!variables.has(variableKey)) {
          diagnostic = {
            code: "compile.flow.variable-missing",
            path: pathFor(path),
            message: 'The Flow variable "' + variableKey + '" does not exist in this Composition.',
            details: { ...site.details, nodeId: site.nodeId(node.id), nodeType: node.nodeType, variableKey },
          };
          return;
        }
      }
      return;
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    for (const [key, child] of Object.entries(value as Record<string, unknown>))
      visit(child, path ? path + "." + key : key);
  };
  visit(node.config, "");
  return diagnostic;
}

function scopedStoryVariableTypeCompatible(actual: string, expected: string): boolean {
  if (expected === "any" || expected === "story-value") return true;
  if (expected === "integer") return actual === "integer";
  if (expected === "number") return actual === "integer" || actual === "decimal";
  if (["string", "item-key", "point-key", "entity-type"].includes(expected))
    return actual === "string" || actual === "enum";
  return true;
}
