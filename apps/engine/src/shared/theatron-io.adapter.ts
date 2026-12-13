import { IoAdapter } from "@nestjs/platform-socket.io";
import type { ServerOptions } from "socket.io";

/**
 * socket.io, minus its habit of killing WebSocket upgrades that are not its own.
 *
 * ## The bug this exists to prevent
 *
 * `engine.io` (under socket.io) attaches an `upgrade` listener to the HTTP server and,
 * for any upgrade whose path is not socket.io's, schedules this:
 *
 * ```js
 * setTimeout(() => {
 *   if (socket.writable && socket.bytesWritten <= 0) socket.end("HTTP/1.1 400 Bad Request…");
 * }, destroyUpgradeTimeout /* 1000 *\/);
 * ```
 *
 * The intent is reasonable — adding a listener suppresses Node's default "no handler,
 * close it" behaviour, so engine.io restores it. The `bytesWritten` guard is meant to
 * spare an upgrade that some other handler already answered. Under Bun that guard does
 * not hold: `GATEWAY_MODULE`'s handshake completes, the plugin sends and receives frames
 * normally, and then **the socket is closed at the one-second mark with code 1006**.
 *
 * 1006 is "abnormal closure, no close frame" — exactly what a flaky network looks like.
 * A plugin with reconnect-and-backoff would have hidden it as an unexplained one-second
 * reconnect loop, forever. It was measured, not reasoned about: see the spike table in
 * `specs/sprints/01-fleet-link.md`.
 *
 * `destroyUpgrade: false` opts out. The behaviour it disables only matters for upgrades
 * nothing handles, and `GATEWAY_MODULE` handles `/gateway` while socket.io handles its
 * own path — so between them nothing is left unclaimed.
 *
 * ## Why an adapter and not an option on the gateway
 *
 * `destroyUpgrade` is an engine.io server option, consumed when the io server is
 * CONSTRUCTED. `@WebSocketGateway({...})` options reach the namespace, not the underlying
 * engine, so there is no decorator that can set it. The adapter is the only seam.
 *
 * Registered in `configureApp`, so `main.ts` and the E2E harness get it identically — a
 * harness whose transport differs from production is a harness that cannot prove the
 * transport.
 */
export class TheatronIoAdapter extends IoAdapter {
  createIOServer(port: number, options?: ServerOptions): unknown {
    return super.createIOServer(port, {
      ...options,
      destroyUpgrade: false,
    } as ServerOptions);
  }
}
