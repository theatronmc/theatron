import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import { GATEWAY_PROTOCOL_VERSION, type GatewayFrame, type GatewayFrameType } from "@apeyron-engineering/shared-types";
import { configuredNodeId } from "engine/shared/environment/runtime.ts";

export function gatewayFrame<T>(type: GatewayFrameType, payload: T): GatewayFrame<T> {
  return {
    v: GATEWAY_PROTOCOL_VERSION,
    id: randomUUID(),
    type,
    ts: new Date().toISOString(),
    payload,
  };
}

export { HEARTBEAT_INTERVAL_SECONDS, HEARTBEAT_DEADLINE_MS } from "@apeyron-engineering/shared-types";

export const HELLO_DEADLINE_MS = 10_000;

export const MAX_FRAME_BYTES = 1024 * 1024;

export const NODE_ID = configuredNodeId() ?? `${hostname()}:${process.pid}`;

export const DEPENDENCY_URL_TTL_SECONDS = 300;

export const ENROLLMENT_ATTEMPTS_METRIC = "theatron_enrollment_attempts_total";
