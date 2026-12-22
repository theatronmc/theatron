import {
  flowNodeAvailability,
  flowNodeRequiredFeature,
  bookNodeSpec,
  type WorkspaceValues,
} from "@apeyron-engineering/shared-types";

export interface FeatureAdmissionNode {
  id: string;
  nodeType: string;
}

/** Existing nodes remain editable after a downgrade; newly introduced gated types must be allowed. */
export async function newNodeFeatureIssues(input: {
  nodes: readonly FeatureAdmissionNode[];
  stored: readonly FeatureAdmissionNode[];
  field?: "nodeType" | "actionType";
  features: () => Promise<WorkspaceValues | null>;
}): Promise<Array<{ code: string; path: string; message: string }>> {
  const kept = new Set(input.stored.map((node) => `${node.id} ${node.nodeType}`));
  const added = input.nodes.filter(
    (node) => flowNodeRequiredFeature(node.nodeType) && !kept.has(`${node.id} ${node.nodeType}`),
  );
  if (!added.length) return [];
  const features = await input.features();
  return added.flatMap((node) => {
    const availability = flowNodeAvailability(node.nodeType, features);
    return availability.available
      ? []
      : [
          {
            code: "node-locked",
            path: `nodes.${node.id}.${input.field ?? "nodeType"}`,
            message: `“${bookNodeSpec(node.nodeType)?.label ?? node.nodeType}” requires “${availability.title}”, which the workspace plan does not include.`,
          },
        ];
  });
}
