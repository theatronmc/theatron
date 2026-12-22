import { normalizeScopedFlow, npcTrigger, type PublishCaptureCandidate } from "@apeyron-engineering/shared-types";
import { extensionDigest, type ExtensionGraph } from "@apeyron-engineering/shared-types/extensions";
import { compileGameplayProgram } from "./gameplay-program-graphs.ts";
import { GameplayGraphInputs, type GraphSource, type VariableTypes } from "./gameplay-graph-inputs.ts";
import { compileReachableScopedFlow, scopedFlowOwners } from "./scoped-flow-model.ts";
import { NPC_PROGRAM_SCOPE } from "./npc-interactions.ts";

export interface ScopedFlowProgram {
  key: string;
  graph: ExtensionGraph;
  root: string;
  scope: string;
  ownerKey: string;
  ownerLabel: string;
  trigger: { id: string; nodeType: string; config: Record<string, unknown> };
  rewards: Record<string, { actionKey: string; cooldownSeconds: number }>;
  /** The runtime its trigger needs: an NPC page's triggers beyond right-click (Sprint 154e); others none. */
  requiredCapabilities: readonly string[];
}

/** Each start has its own captured values; rewards retain their shared authored action identity. */
export function compileScopedFlowGraphs(
  candidate: PublishCaptureCandidate,
  variables: VariableTypes,
  externals: VariableTypes,
): ScopedFlowProgram[] {
  const programsBySubject = new Map(candidate.npcPrograms.programs.map((program) => [program.subjectNodeId, program]));
  const owners = [
    ...scopedFlowOwners(candidate).map((owner) => ({
      ...owner,
      flow: normalizeScopedFlow(owner.scope, owner.flow),
      entryId: "theatron:gameplay.called",
    })),
    // Every NPC program owner compiles its page's interaction in the runtime's `npc` scope (Sprint 154e-3c).
    ...candidate.npcPrograms.owners.map((owner) => ({
      scope: NPC_PROGRAM_SCOPE,
      ownerKey: owner.ownerKey,
      label: owner.label,
      flow: normalizeScopedFlow("npc-page", programsBySubject.get(owner.subjectNodeId)!.flow),
      entryId: "theatron:gameplay.npc-called",
    })),
  ];
  const programs: ScopedFlowProgram[] = [];
  for (const owner of owners) {
    const compiled = compileReachableScopedFlow(owner.flow);
    const nodes = new Map(compiled.nodes.map((node) => [node.id, node]));
    for (const startId of compiled.startNodeIds) {
      const start = nodes.get(startId)!;
      const graph: ExtensionGraph = {
        protocol: 1,
        scope: "player",
        nodes: [{ id: "called", entryId: owner.entryId, revision: 1, configuration: {} }],
        edges: [],
      };
      const context = new Map<string, GraphSource>();
      for (const [port, aliases] of Object.entries({
        playerName: ["player", "player.name"],
        playerUuid: ["player_uuid", "player.uuid"],
        worldName: ["world"],
        ownerLabel: ["npc", "region", "point"],
        x: ["x"],
        y: ["y"],
        z: ["z"],
      }))
        for (const alias of aliases)
          context.set(alias, { node: "called", port, type: ["x", "y", "z"].includes(port) ? "integer" : "string" });
      const inputs = new GameplayGraphInputs(graph, variables, context, externals);
      const { rewards } = compileGameplayProgram(
        graph,
        inputs,
        compiled.nodes,
        compiled.edges,
        startId,
        owner.ownerKey,
        variables,
        externals,
      );
      if (graph.edges.length === 0) continue;
      programs.push({
        key: `module:gameplay/${extensionDigest([owner.scope, owner.ownerKey, startId])}`,
        graph,
        root: "called",
        scope: owner.scope,
        ownerKey: owner.ownerKey,
        ownerLabel: owner.label,
        trigger: { id: startId, nodeType: start.nodeType, config: start.config },
        rewards,
        requiredCapabilities: npcTrigger(start.nodeType)?.spec.requiredCapabilities ?? [],
      });
    }
  }
  return programs;
}
