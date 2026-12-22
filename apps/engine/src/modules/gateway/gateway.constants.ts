import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import { GATEWAY_PROTOCOL_VERSION, type GatewayFrame, type GatewayFrameType } from "@apeyron-engineering/shared-types";
import { configuredNodeId } from "engine/shared/environment/runtime.ts";

/**
 * Wrap a payload in the frame envelope.
 *
 * Callers that hold a live connection go through `LinkGatewayServer`'s own `send`, which
 * writes to a socket it owns. This exists for the other direction — publishing to
 * `DISPATCH_BUS`, where the caller has a `serverId` and no idea which replica holds the
 * socket, so it must hand over a complete frame rather than a type and a payload.
 *
 * `ts` is the SENDER's clock and is diagnostic only: nothing authorizes or expires on it.
 */
export function gatewayFrame<T>(type: GatewayFrameType, payload: T): GatewayFrame<T> {
  return {
    v: GATEWAY_PROTOCOL_VERSION,
    id: randomUUID(),
    type,
    ts: new Date().toISOString(),
    payload,
  };
}

/**
 * Heartbeat cadence and the link-dead deadline live in shared-types so CORE's fleet read model
 * can apply the same deadline without importing GATEWAY (the boundary rule forbids that edge).
 */
export { HEARTBEAT_INTERVAL_SECONDS, HEARTBEAT_DEADLINE_MS } from "@apeyron-engineering/shared-types";

/**
 * How long a socket may stay open having authenticated but never sent `link.hello`.
 *
 * Without this an attacker with one valid credential can hold sockets open indefinitely
 * doing nothing, and a plugin that crashes mid-handshake leaves a session row open until
 * something else reaps it.
 */
export const HELLO_DEADLINE_MS = 10_000;

/**
 * Largest frame the engine will parse.
 *
 * Most frames are hundreds of bytes — a heartbeat, a position snapshot. A viewport tile chunk
 * carries one base64-encoded terrain tile; a 128×128 tile is tens of kilobytes.
 * The ceiling is set well above that so a tile is never truncated into a socket close, while still
 * bounding what one frame can make the engine buffer. The largest legitimate frame is the Content
 * capability catalog: a real Paper 1.21.4 server reports every material, item, block, tag and sound
 * (277,169 bytes measured live), and newer targets report more. A frame over the ceiling closes the
 * link, and the plugin resends its catalog on every reconnect, so the ceiling must hold it with room.
 */
export const MAX_FRAME_BYTES = 1024 * 1024;

/**
 * Which engine replica this process is.
 *
 * `SessionRegistry` routes on it once there is more than one. In Kubernetes the pod name
 * is the natural value and is injected via the downward API; the fallback keeps it unique
 * per process on a developer's machine, where two `bun --watch` engines on different
 * ports is a normal afternoon.
 */
export const NODE_ID = configuredNodeId() ?? `${hostname()}:${process.pid}`;

/**
 * Lifetime of a presigned dependency-download URL (sprint 20, ADR-0037 amendment).
 *
 * Short on purpose: the URL grants unauthenticated read of one private object to anyone who
 * holds it, so it must outlive only the download it was minted for. Five minutes covers a slow
 * multi-megabyte pull on a bad connection without leaving a broadly-usable link lying around,
 * and it is minted fresh per download so no cached `link.ready` ever carries a stale one.
 */
export const DEPENDENCY_URL_TTL_SECONDS = 300;

/** Prometheus counter of `/theatron link` enrollments, by `outcome` (ok|expired|revoked|used|unknown). */
export const ENROLLMENT_ATTEMPTS_METRIC = "theatron_enrollment_attempts_total";
