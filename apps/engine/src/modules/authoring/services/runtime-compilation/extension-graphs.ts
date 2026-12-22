import { CONTENT_KIND, type PublishCaptureCandidate } from "@apeyron-engineering/shared-types";
import { RuntimeCompilationError } from "engine/modules/authoring/services/runtime-kind-compiler.registry.ts";

/** Dedicated capture must account for every raw graph before the generic compiler skips it. */
export function assertCapturedExtensionGraphs(candidate: PublishCaptureCandidate) {
  const graphs = candidate.composition.components.filter((component) => component.kind === CONTENT_KIND.FLOW_GRAPH);
  if (!graphs.length) return;
  const resources = candidate.contributedResources ?? [];
  if (
    !resources.some((resource) => resource.kind === "theatron:extensions.lock") ||
    graphs.some(
      (graph) =>
        !resources.some(
          (resource) => resource.kind === "theatron:flow.graph" && resource.key === `direct:component/${graph.key}`,
        ),
    )
  )
    throw new RuntimeCompilationError([
      { code: "compile.graph-capture-missing", path: "graphs", message: "Game rule compilation is not available." },
    ]);
}
