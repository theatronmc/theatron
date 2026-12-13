package com.apeyron.theatron.plugin.link;

import java.util.Set;

/**
 * The Java half of the link contract.
 *
 * <p><b>This mirrors {@code packages/shared-types/src/gateway.ts} by hand.</b> The engine
 * is TypeScript and this is Java, so there is no shared source of truth to generate from
 * (that decision is deferred to sprint 02, when the package manifest doubles the contract
 * surface). Hand-written DTOs in two languages drift silently, so the drift is made loud
 * rather than prevented: every frame carries {@code v}, and a peer that does not
 * recognise it refuses the connection instead of parsing a shape it does not understand.
 *
 * <p><b>Change either side and you must change the other, and bump the version.</b>
 */
public final class GatewayContract {

    private GatewayContract() {}

    /** Must equal {@code GATEWAY_PROTOCOL_VERSION} in the TypeScript contract. */
    public static final int PROTOCOL_VERSION = 2;

    /** The path the plugin dials. */
    public static final String PATH = "/gateway";

    /**
     * Declared on the handshake so an out-of-date jar is refused before a socket exists,
     * with a reason, rather than after a frame turns out to be unparseable.
     */
    public static final String PROTOCOL_HEADER = "X-Theatron-Protocol";

    // ---- frame types -----------------------------------------------------

    public static final String HELLO = "link.hello";
    public static final String READY = "link.ready";
    public static final String HEARTBEAT = "link.heartbeat";
    public static final String HEARTBEAT_ACK = "link.heartbeat.ack";
    public static final String ERROR = "link.error";

    /**
     * engine → plugin: a release was published this server should stage (sprint 20, ADR-0039).
     * Carries the same {@code pluginUpdate} + {@code dependencies} shape {@link #READY} does, pushed
     * down the already-open link so a connected server does not wait for a reconnect. Like every
     * added type it does NOT bump {@link #PROTOCOL_VERSION} — an old jar drops it.
     */
    public static final String PLUGIN_UPDATE = "plugin.update";

    /** engine → plugin: a sealed deployment is ready for proof-authenticated download. */
    public static final String DEPLOYMENT_AVAILABLE = "deployment.available";

    /** Additive link.hello capability: this jar can consume sealed runtime deployments. */
    public static final String PROTECTED_RUNTIME_CAPABILITY = "theatron:protected-runtime.v1";
    public static final String EXTENSION_GRAPH_RUNTIME_CAPABILITY = "flow:extensions-v1";
    /** Requests checkout-owned runtime jars; the Engine authorizes it only on a development loopback link. */
    public static final String LOCAL_DEVELOPMENT_CAPABILITY = "theatron:local-development.v1";
    /** Additive bounded live-map viewport protocol. */
    public static final String MAP_VIEWPORT_CAPABILITY = "theatron:map.viewport.v1";
    /** Additive selected-world live Region catalog protocol. */
    public static final String REGION_CATALOG_CAPABILITY = "theatron:region.catalog.v1";
    /**
     * This kernel hands the Diagnostics Module its server file write surface (ADR-0130); the engine also
     * requires {@code diagnostics} among the loaded modules before offering a change.
     */
    public static final String SERVER_FILE_CHANGES_CAPABILITY = "theatron:server-file-changes.v1";

    /** plugin → engine: the sealed deployment is persisted in the local runtime store. */
    public static final String DEPLOYMENT_STAGED = "deployment.staged";
    /** plugin → engine: the sealed deployment became the active local deployment. */
    public static final String DEPLOYMENT_APPLIED = "deployment.applied";
    /** plugin → engine: the sealed deployment could not be staged or applied. */
    public static final String DEPLOYMENT_FAILED = "deployment.failed";

    // ---- close codes -----------------------------------------------------
    // 4000-4999 is RFC 6455's application range, so none of these can collide with a
    // transport-level code.

    /** No credential, or one that does not verify. The operator must re-pair. */
    public static final int CLOSE_UNAUTHORIZED = 4001;
    /** The engine does not speak our protocol version. The operator must update the jar. */
    public static final int CLOSE_PROTOCOL_VERSION_MISMATCH = 4002;
    /** Credential is good, but the server is deactivated in the dashboard. */
    public static final int CLOSE_SERVER_INACTIVE = 4003;
    /** A newer link for this same server took over. Only ever sent to the OLD socket. */
    public static final int CLOSE_SUPERSEDED = 4004;
    /** A frame was malformed or out of order. */
    public static final int CLOSE_PROTOCOL_ERROR = 4005;
    /** No heartbeat within the deadline. */
    public static final int CLOSE_HEARTBEAT_TIMEOUT = 4006;
    /** The engine is shutting down or draining. */
    public static final int CLOSE_GOING_AWAY = 4007;
    /** The engine requires a newer Theatron runtime. */
    public static final int CLOSE_REQUIRED_UPDATE = 4008;

    /**
     * Codes after which reconnecting is pointless until a human does something.
     *
     * <p>This set is the difference between a plugin that stops and tells its operator
     * what to fix, and one that hammers an engine forever with a credential that will
     * never be accepted — a denial-of-service against our own service, one customer at a
     * time. When one of these arrives the client stops and the reason goes to the console.
     *
     * <p><b>{@link #CLOSE_UNAUTHORIZED} is deliberately NOT here</b>, and that is the
     * subtle one. It usually means our 30-day server token has expired — something the
     * plugin repairs by itself by renewing it with the installation proof. Treating it as
     * terminal would take a server permanently offline a month after a working install, for
     * a reason its operator did nothing to cause. An installation that is genuinely rejected
     * fails the renewal call instead, which IS terminal.
     *
     * <p>{@link #CLOSE_SUPERSEDED} is absent too: the connection that displaced this one
     * is already live, so the plugin is not broken. It still must not be retried eagerly —
     * see the backoff floor in {@code LinkClient}.
     */
    public static final Set<Integer> TERMINAL_CLOSE_CODES =
        Set.of(CLOSE_PROTOCOL_VERSION_MISMATCH, CLOSE_SERVER_INACTIVE, CLOSE_REQUIRED_UPDATE);

    /** What to tell the operator, in words they can act on. */
    public static String explain(int closeCode) {
        return switch (closeCode) {
            case CLOSE_UNAUTHORIZED ->
                "the engine rejected this server's credential — re-link the server in the Theatron dashboard";
            case CLOSE_PROTOCOL_VERSION_MISMATCH ->
                "this plugin speaks protocol v" + PROTOCOL_VERSION
                    + ", which the engine does not — update the Theatron jar";
            case CLOSE_SERVER_INACTIVE ->
                "this server is deactivated in the Theatron dashboard — re-activate it there";
            case CLOSE_REQUIRED_UPDATE ->
                "update the Theatron plugin and re-link this server from Studio";
            case CLOSE_SUPERSEDED -> "another connection for this server took over";
            case CLOSE_PROTOCOL_ERROR -> "the engine rejected a frame we sent";
            case CLOSE_HEARTBEAT_TIMEOUT -> "the engine stopped hearing our heartbeat";
            case CLOSE_GOING_AWAY -> "the engine is restarting";
            default -> "connection closed (code " + closeCode + ")";
        };
    }
}
