import { useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { useStoreApi, type Connection, type Edge, type OnConnectStart } from "@xyflow/react";
import type { FlowPageBody } from "@apeyron-engineering/shared-types";
import {
  compatibleHandles,
  connectedPage,
  type ConnectionStart,
} from "@/features/studio-flow/components/flow/canvas/page-connection";

const onHandle = (target: EventTarget) => target instanceof Element && target.closest(".react-flow__handle") !== null;

export function usePageCanvasConnection({
  page,
  onChange,
  setConnectionError,
}: {
  page: FlowPageBody;
  onChange: (page: FlowPageBody) => boolean;
  setConnectionError: (message: string | null) => void;
}) {
  const store = useStoreApi();
  const [dragging, setDragging] = useState<ConnectionStart | null>(null);
  const dragEnded = useRef(false);
  const connectionInProgress = useMemo(
    () => (dragging ? { start: dragging, handles: compatibleHandles(page, dragging) } : null),
    [page, dragging],
  );
  const isValidConnection = (connection: Connection | Edge) => connectedPage(page, connection) !== null;
  const connect = (connection: Connection) => {
    const next = connectedPage(page, connection);
    if (!next) return;
    setConnectionError(null);
    onChange(next);
  };
  const onConnectStart: OnConnectStart = (_event, { nodeId, handleId, handleType }) => {
    if (nodeId && handleType) setDragging({ nodeId, handleId, handleType });
  };
  const onClickConnectEnd = () => setDragging(null);
  const onConnectEnd = () => {
    dragEnded.current = true;
    store.setState({ connectionClickStartHandle: null });
    setDragging(null);
  };
  const cancel = () => {
    if (store.getState().connection.inProgress) return;
    store.setState({ connectionClickStartHandle: null });
    setDragging(null);
  };
  const onPointerDown = (event: PointerEvent) => {
    dragEnded.current = false;
    if (!onHandle(event.target)) cancel();
  };
  const ignoreClickOfDrag = (event: MouseEvent) => {
    if (dragEnded.current && onHandle(event.target)) event.stopPropagation();
  };

  return {
    connect,
    isValidConnection,
    onConnectStart,
    onConnectEnd,
    onClickConnectEnd,
    onPointerDown,
    ignoreClickOfDrag,
    cancel,
    connectionInProgress,
  };
}
