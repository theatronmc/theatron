import type { Connection, Edge } from "@xyflow/react";
import { validateCompositionPage, type FlowPageBody } from "@apeyron-engineering/shared-types";
import { flowCanvasTargetPort } from "@/features/studio-flow/components/flow/flow-canvas-ports";
import { releaseWiredInput } from "@/features/studio-flow/components/flow/flow-extension-editing";

function pageWithConnection(page: FlowPageBody, connection: Connection | Edge): FlowPageBody {
  const targetPort = flowCanvasTargetPort(
    page,
    connection.source,
    connection.sourceHandle ?? "",
    connection.target,
    connection.targetHandle ?? "",
  );
  const released = releaseWiredInput(page, connection.target, targetPort);
  return {
    ...released,
    edges: [
      ...page.edges,
      {
        id: crypto.randomUUID(),
        source: connection.source,
        sourcePort: connection.sourceHandle ?? "",
        target: connection.target,
        targetPort,
      },
    ],
  };
}

/** Wire two nodes together when the result is a valid page, and report why it is refused otherwise. */
export function usePageCanvasConnection({
  page,
  onChange,
  setConnectionError,
}: {
  page: FlowPageBody;
  onChange: (page: FlowPageBody) => boolean;
  setConnectionError: (message: string | null) => void;
}) {
  const connect = (connection: Connection) => {
    const next = pageWithConnection(page, connection);
    const issue = validateCompositionPage(next)[0];
    if (issue) {
      setConnectionError(issue.message);
      return;
    }
    setConnectionError(null);
    onChange(next);
  };
  const isValidConnection = (connection: Connection | Edge) =>
    validateCompositionPage(pageWithConnection(page, connection)).length === 0;

  return { connect, isValidConnection };
}
