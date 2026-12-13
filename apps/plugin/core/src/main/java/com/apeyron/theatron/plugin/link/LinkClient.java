package com.apeyron.theatron.plugin.link;

import com.apeyron.theatron.plugin.runtime.InstallationProofSigner;
import com.google.gson.JsonObject;

import java.net.URI;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.Executors;
import java.util.concurrent.locks.Condition;
import java.util.concurrent.locks.ReentrantLock;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * The outbound link to the Theatron engine (ADR-0010: we dial out; nothing ever dials in).
 *
 * <h2>Nothing here touches the main thread</h2>
 *
 * Every network operation runs on {@code HttpClient}'s own executor or on {@link #scheduler},
 * a single daemon thread this class owns. The Bukkit API is never called from either — the
 * two values the link reports arrive through {@link ServerMetrics}, whose Bukkit-backed
 * implementation samples them on the main thread and publishes through volatiles.
 *
 * <p>Depending on the interface rather than that implementation is what makes the rule
 * enforceable instead of merely stated: <b>this class has no compile-time path to Bukkit
 * at all</b>, so "just read {@code Bukkit.getOnlinePlayers()} here" is not an option
 * someone can take in a hurry. That is ADR-0012 held by the type system rather than by
 * everyone remembering.
 *
 * <h2>Reconnect is jittered, and that is not a detail</h2>
 *
 * When the engine restarts, every plugin in the fleet is disconnected within the same
 * second. Unjittered exponential backoff means they all retry at the same instant, then
 * all retry again together — a thundering herd aimed at an engine that has just started
 * and is at its least able to absorb it. The delay is therefore drawn uniformly from
 * {@code [exp/2, exp]}, which spreads a fleet across the window instead of stacking it on
 * the edge.
 *
 * <h2>Some failures are terminal</h2>
 *
 * A revoked credential will never start working. Retrying it forever is a
 * denial-of-service against our own engine, so {@link GatewayContract#TERMINAL_CLOSE_CODES}
 * stops the client and prints something the operator can act on. Everything else retries.
 *
 * <h2>The server token renews itself</h2>
 *
 * The token lasts 30 days. It is renewed through {@link ServerTokenRenewer} before a connect once
 * fewer than {@link ServerTokens#RENEW_BEFORE} remain (or it already expired), every
 * {@link #RENEWAL_CHECK_INTERVAL} while linked, and after the engine refuses it on the handshake
 * ({@code 4001}). The engine refusing the RENEWAL is most likely the installation itself being
 * gone, but its one opaque 401 also covers a skewed clock or rotated engine keys, which heal on
 * their own — so it does not stop the link either: it retries every {@link #REFUSED_RENEWAL_BACKOFF_MS}
 * and says so loudly. The installation identity on disk is never cleared here.
 */
public final class LinkClient {

    /**
     * A frame from the engine that this class does not handle itself.
     *
     * <h2>Why a callback and not a direct call into the capability</h2>
     *
     * The class doc above states that {@code LinkClient} <b>has no compile-time path to
     * Bukkit at all</b>, and that this is ADR-0012 held by the type system rather than by
     * everyone remembering. Handing a frame directly to a product runtime here would end that
     * separation and make Bukkit reachable from the network client.
     *
     * <p>So the frame leaves as JSON. Everything Bukkit-shaped happens on the other side of
     * this interface, in a class that is allowed to know about it.
     *
     * <h2>Threading — read before implementing</h2>
     *
     * <p><b>This is called on a NETWORK thread, never the main thread.</b> An implementation
     * that touches the world, an entity or a player MUST hop through
     * its module-owned main-thread seam itself. Nothing here does it for you.
     */
    @FunctionalInterface
    public interface FrameListener {
        void onFrame(String type, JsonObject payload);
    }

    /**
     * A notification that the link's {@link State} changed.
     *
     * <h2>Why this exists</h2>
     *
     * Without it, {@link #state()} is poll-only: a caller can ask "are you linked?" but is
     * never told "you just became linked". {@code /theatron link} needs the second one — it
     * fires a connection and returns, and has no way to report the outcome to whoever ran it
     * short of telling them to go and poll {@code /theatron status} themselves. This is that
     * missing seam, and nothing more: it carries the three plain values a message can be
     * built from and no Bukkit type, so {@link LinkClient} keeps having <b>no compile-time
     * path to Bukkit at all</b> (see the class doc).
     *
     * <h2>Threading — read before implementing</h2>
     *
     * <p><b>This is called on a NETWORK thread or on the reconnect scheduler, never the main
     * thread</b> — exactly like {@link FrameListener}, and for the same reason. An
     * implementation that touches the world, an entity or a player MUST hop through
     * {@code Bukkit.getScheduler().runTask(...)} itself. Nothing here does it for you.
     *
     * <p>{@code lastError} is already phrased for a human (via {@link GatewayContract#explain}
     * or the terminal-failure message); {@code serverName} is the engine-assigned name, set
     * before this fires on {@link State#LINKED} and stale otherwise.
     */
    @FunctionalInterface
    public interface StateListener {
        void onState(State state, String lastError, String serverName);
    }

    /** What {@code /theatron status} reports. */
    public enum State {
        /** No credential configured — nothing to connect with yet. */
        NOT_CONFIGURED,
        CONNECTING,
        LINKED,
        /** Disconnected, and a retry is scheduled. */
        RETRYING,
        /** Stopped for a reason retrying cannot fix. {@link #lastError} says which. */
        STOPPED
    }

    private static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(15);
    private static final long BACKOFF_BASE_MS = 2_000L;
    private static final long BACKOFF_MAX_MS = 5 * 60_000L;

    /**
     * The floor after being superseded — far above {@link #BACKOFF_BASE_MS} on purpose.
     *
     * <p>A supersede is not a transient fault. If it is a genuine reconnect race the loser
     * is already replaced and nobody is waiting on it; if it is two processes sharing a
     * credential, a short delay is exactly what keeps them fighting.
     */
    private static final long SUPERSEDED_BACKOFF_MS = 60_000L;

    /** How often a linked client checks whether its token is due: the link itself never re-reads it. */
    static final Duration RENEWAL_CHECK_INTERVAL = Duration.ofHours(6);

    /**
     * The floor after a refused renewal. A re-link from Studio fixes it within minutes of being noticed;
     * a clock or key problem needs someone too. Slow enough to be no load on the engine, whose route
     * allows 60 an hour.
     */
    static final long REFUSED_RENEWAL_BACKOFF_MS = 30 * 60_000L;

    static final String RENEWAL_REFUSED =
        "Theatron no longer accepts this server's installation (it was linked again from another "
            + "machine, or the server was deactivated or deleted in Studio) — link this server from Studio";

    private final Logger log;
    private final LinkConfig config;
    private final ServerMetrics metrics;
    private final ServerCredential credential;
    private final Supplier<String> pluginVersion;
    private final Supplier<String> minecraftVersion;
    private final Supplier<String> serverBrand;
    private final BooleanSupplier localDevelopment;
    private final Supplier<Frames.ModuleHealth> moduleHealth;
    private final Supplier<Optional<InstallationProofSigner>> installationProofSigner;
    private final ServerTokenRenewer renewer;
    /** Never null — an absent listener is a no-op, so no call site carries a null check. */
    private final FrameListener listener;
    /** Never null — same rule as {@link #listener}: a no-op stand-in keeps every call site clean. */
    private final StateListener stateListener;

    private final HttpClient http;
    private final ScheduledExecutorService scheduler;
    private final java.util.concurrent.ExecutorService httpExecutor;
    /**
     * Outbound send pipeline. {@code java.net.http.WebSocket} forbids a second {@code sendText}
     * before the previous one's {@code CompletableFuture} completes, so ONE writer thread owns the
     * socket and every frame queues for it.
     *
     * <p>Two queues, and <b>control always wins</b>: heartbeats, hello and acks must never wait
     * behind a map response burst, or a large terrain sync would delay a heartbeat past its deadline
     * and the engine would drop the link mid-sync (close {@code 4006}). Map responses are bounded and
     * coalesced by viewport consumer. A slow link sheds an obsolete response as a whole, rather than
     * claiming completion after losing arbitrary chunks.
     */
    /** Shared 2 MiB response cap keeps the full 16-consumer queue at 32 MiB. */
    public static final long MAX_MAP_BATCH_BYTES =
        com.apeyron.theatron.api.MapViewportTransportLimits.MAX_BATCH_BYTES;
    /** There can be one complete queued response for each active viewport lease. */
    private static final int MAX_QUEUED_MAP_BATCHES =
        com.apeyron.theatron.api.MapViewportTransportLimits.MAX_QUEUED_BATCHES;
    private static final long MAX_QUEUED_MAP_BYTES =
        com.apeyron.theatron.api.MapViewportTransportLimits.MAX_QUEUED_TERRAIN_BYTES;
    private final ReentrantLock sendLock = new ReentrantLock();
    private final Condition sendReady = sendLock.newCondition();
    private final ArrayDeque<String> controlQueue = new ArrayDeque<>();
    private final LinkedHashMap<String, MapBatch> mapQueue = new LinkedHashMap<>();
    private volatile boolean sending = true;
    private long queuedMapBytes = 0;
    private long droppedMapBatches = 0;
    private MapBatch activeMapBatch;
    private int activeMapFrameIndex;
    private Thread sendThread;

    /** Compatibility-friendly name for link callers that do not depend on the module API. */
    public interface MapBatchDelivery extends com.apeyron.theatron.api.MapBatchDelivery {
        static MapBatchDelivery noop() {
            return new MapBatchDelivery() {
                @Override public void accepted() {}
                @Override public void discarded() {}
            };
        }
    }

    /** Guards against a stop() racing an in-flight reconnect. */
    private final AtomicBoolean running = new AtomicBoolean(false);

    private volatile State state = State.NOT_CONFIGURED;
    private volatile String lastError = null;
    private volatile String serverName = null;
    private volatile java.net.http.WebSocket socket = null;
    private volatile ScheduledFuture<?> heartbeatTask = null;
    private volatile ScheduledFuture<?> retryTask = null;
    private volatile ScheduledFuture<?> renewalTask = null;
    /** Set by a {@code 4001}: the next connect renews before it dials, whatever the token's {@code exp} says. */
    private volatile boolean renewBeforeConnect = false;
    private final AtomicBoolean renewalInFlight = new AtomicBoolean(false);
    private volatile int attempt = 0;
    private volatile long linkedSince = 0L;
    private volatile Runnable serverDeactivated = () -> { };

    /**
     * Without a {@link FrameListener} — the link and nothing else.
     *
     * <p>Kept because that is genuinely all some callers want: {@code LinkProbe} exercises
     * the handshake against a real engine and has no world to put anything in. A test that
     * had to invent a listener to prove a reconnect would be a test carrying weight for a
     * feature it is not about.
     */
    public LinkClient(
        Logger log,
        LinkConfig config,
        ServerMetrics metrics,
        ServerCredential credential,
        Supplier<String> pluginVersion,
        Supplier<String> minecraftVersion,
        Supplier<String> serverBrand
    ) {
        this(log, config, metrics, credential, pluginVersion, minecraftVersion, serverBrand,
            (type, payload) -> { /* no listener: frames we do not handle are dropped */ });
    }

    /**
     * With a {@link FrameListener} but no {@link StateListener} — the engine's frames reach the
     * world, but nobody is told when the link's own state changes.
     *
     * <p>Kept as the no-state-listener overload for the same reason the no-frame-listener one
     * above is kept: a caller that only wants the link, or the frames, should not have to
     * invent a listener it does not use.
     */
    public LinkClient(
        Logger log,
        LinkConfig config,
        ServerMetrics metrics,
        ServerCredential credential,
        Supplier<String> pluginVersion,
        Supplier<String> minecraftVersion,
        Supplier<String> serverBrand,
        FrameListener listener
    ) {
        this(log, config, metrics, credential, pluginVersion, minecraftVersion, serverBrand,
            listener, (state, lastError, serverName) -> { /* no listener: state changes go unobserved */ });
    }

    public LinkClient(
        Logger log,
        LinkConfig config,
        ServerMetrics metrics,
        ServerCredential credential,
        Supplier<String> pluginVersion,
        Supplier<String> minecraftVersion,
        Supplier<String> serverBrand,
        FrameListener listener,
        StateListener stateListener
    ) {
        this(log, config, metrics, credential, pluginVersion, minecraftVersion, serverBrand,
            Optional::empty, listener, stateListener);
    }

    public LinkClient(
        Logger log,
        LinkConfig config,
        ServerMetrics metrics,
        ServerCredential credential,
        Supplier<String> pluginVersion,
        Supplier<String> minecraftVersion,
        Supplier<String> serverBrand,
        Supplier<Optional<InstallationProofSigner>> installationProofSigner,
        FrameListener listener,
        StateListener stateListener
    ) {
        this(log, config, metrics, credential, pluginVersion, minecraftVersion, serverBrand,
            () -> false, () -> null, installationProofSigner, listener, stateListener);
    }

    public LinkClient(
        Logger log,
        LinkConfig config,
        ServerMetrics metrics,
        ServerCredential credential,
        Supplier<String> pluginVersion,
        Supplier<String> minecraftVersion,
        Supplier<String> serverBrand,
        BooleanSupplier localDevelopment,
        Supplier<Frames.ModuleHealth> moduleHealth,
        Supplier<Optional<InstallationProofSigner>> installationProofSigner,
        FrameListener listener,
        StateListener stateListener
    ) {
        this(log, config, metrics, credential, pluginVersion, minecraftVersion, serverBrand,
            localDevelopment, moduleHealth, installationProofSigner, listener, stateListener,
            ServerTokenRenewer.unavailable());
    }

    public LinkClient(
        Logger log,
        LinkConfig config,
        ServerMetrics metrics,
        ServerCredential credential,
        Supplier<String> pluginVersion,
        Supplier<String> minecraftVersion,
        Supplier<String> serverBrand,
        BooleanSupplier localDevelopment,
        Supplier<Frames.ModuleHealth> moduleHealth,
        Supplier<Optional<InstallationProofSigner>> installationProofSigner,
        FrameListener listener,
        StateListener stateListener,
        ServerTokenRenewer renewer
    ) {
        this.log = log;
        this.config = config;
        this.metrics = metrics;
        this.credential = credential;
        this.pluginVersion = pluginVersion;
        this.minecraftVersion = minecraftVersion;
        this.serverBrand = serverBrand;
        this.localDevelopment = localDevelopment;
        this.moduleHealth = java.util.Objects.requireNonNull(moduleHealth);
        this.installationProofSigner = installationProofSigner;
        this.renewer = java.util.Objects.requireNonNull(renewer);
        this.listener = listener;
        this.stateListener = stateListener;

        // Timers only: heartbeats and reconnect backoff. One thread is plenty, and both
        // are daemons so a server shutting down never waits on our reconnect timer.
        this.scheduler = Executors.newSingleThreadScheduledExecutor(
            daemonFactory("theatron-link-timer"));

        // A SEPARATE pool for HttpClient, and this is not tidiness.
        //
        // Sharing the single-threaded scheduler with HttpClient stalls the connect: the
        // client runs response handling and every dependent stage on its executor, and
        // the WebSocket handshake completes through the same one thread the earlier stage
        // is still occupying. The observable symptom is the best possible argument for
        // separating them — the link sits in CONNECTING forever, logging nothing at all,
        // because the failure is an absence of progress rather than an error.
        this.httpExecutor = Executors.newCachedThreadPool(daemonFactory("theatron-link-io"));
        this.sendThread = new Thread(this::drainOutbound, "theatron-link-send");
        this.sendThread.setDaemon(true);
        this.sendThread.start();

        this.http = TheatronHttp.newClient(httpExecutor);
    }

    private static java.util.concurrent.ThreadFactory daemonFactory(String name) {
        return r -> {
            Thread t = new Thread(r, name);
            t.setDaemon(true);
            return t;
        };
    }

    // ---- lifecycle -------------------------------------------------------

    public void start() {
        if (!config.isConfigured()) {
            transition(State.NOT_CONFIGURED, "engine URL not configured");
            return;
        }
        if (!credential.isPresent()) {
            transition(State.NOT_CONFIGURED, "server must be linked from Studio");
            return;
        }
        if (!running.compareAndSet(false, true)) return;
        connect();
    }

    public void stop() {
        running.set(false);
        cancel(heartbeatTask);
        cancel(retryTask);
        cancel(renewalTask);
        var current = socket;
        if (current != null) {
            // A clean 1001 (going away) tells the engine this was a shutdown rather than
            // a crash, so the dashboard shows the server going offline deliberately.
            current.sendClose(java.net.http.WebSocket.NORMAL_CLOSURE, "server stopping");
        }
        scheduler.shutdownNow();
        httpExecutor.shutdownNow();
        sendLock.lock();
        try {
            sending = false;
            sendReady.signalAll();
        } finally {
            sendLock.unlock();
        }
        sendThread.interrupt();
    }

    // ---- connecting ------------------------------------------------------

    private void connect() {
        if (!running.get()) return;
        // Keep the standing lastError (a reconnect keeps showing why the last drop happened
        // until it either succeeds or fails again); this only advances the state word.
        transition(State.CONNECTING, lastError);

        serverToken()
            .thenCompose(this::openSocket)
            .whenComplete((ws, failure) -> {
                if (failure == null) return;
                Throwable cause = rootCause(failure);
                // The distinction is carried by the EXCEPTION TYPE, never by matching on
                // the message text: a reworded message must not silently turn a terminal
                // failure into an infinite retry loop.
                if (cause instanceof TerminalLinkException) stopWith(cause.getMessage());
                else if (cause instanceof RenewalRefusedException) refusedRenewalRetry();
                else scheduleRetry(cause.getMessage());
            });
    }

    /**
     * The token to dial with, renewed first when it is due, expired, or was just refused.
     *
     * <p>A renewal that fails for a retryable reason is not fatal while the current token still
     * works: the link comes up on it and the periodic check tries again. Only an expired or refused
     * token waits for the renewal, with the usual backoff.
     */
    private CompletableFuture<String> serverToken() {
        Optional<String> stored = credential.get();
        if (stored.isEmpty()) {
            return CompletableFuture.failedFuture(new TerminalLinkException(
                "link this server from Studio before connecting"));
        }
        String current = stored.get();
        boolean forced = renewBeforeConnect;
        if (!forced && !ServerTokens.renewalDue(current, java.time.Instant.now())) {
            return CompletableFuture.completedFuture(current);
        }
        return renew(current).handle((fresh, failure) -> {
            if (failure == null) return adopt(current, fresh);
            Throwable cause = rootCause(failure);
            if (cause instanceof ServerTokenRenewer.Refused) {
                throw new RenewalRefusedException();
            }
            if (!forced && !ServerTokens.expired(current, java.time.Instant.now())) {
                log.warning("[Theatron] Could not renew the server token yet (" + cause.getMessage()
                    + "); connecting with the current one and trying again later.");
                return current;
            }
            throw new IllegalStateException("could not renew the server token: " + cause.getMessage());
        });
    }

    /** A renewer that throws instead of failing its future must not escape onto the timer thread. */
    private CompletableFuture<String> renew(String current) {
        try {
            return renewer.renew(current);
        } catch (RuntimeException e) {
            return CompletableFuture.failedFuture(e);
        }
    }

    /** Takes the renewed token, unless a re-link or unlink replaced the credential meanwhile. */
    private String adopt(String previous, String fresh) {
        renewBeforeConnect = false;
        if (credential.replace(previous, fresh)) {
            log.info("[Theatron] Server token renewed" + ServerTokens.expiresAt(fresh)
                .map(exp -> " (valid until " + exp + ")").orElse("") + ".");
        }
        return fresh;
    }

    /** The linked-client check: renew in the background when due, without touching the live socket. */
    void renewIfDue() {
        if (!running.get()) return;
        Optional<String> stored = credential.get();
        if (stored.isEmpty() || !ServerTokens.renewalDue(stored.get(), java.time.Instant.now())) return;
        if (!renewalInFlight.compareAndSet(false, true)) return;
        String current = stored.get();
        renew(current).whenComplete((fresh, failure) -> {
            renewalInFlight.set(false);
            if (failure == null) {
                if (running.get()) adopt(current, fresh);
                return;
            }
            Throwable cause = rootCause(failure);
            if (cause instanceof ServerTokenRenewer.Refused) {
                // The live link stays up; the next connect hits the same refusal and stops there.
                log.severe("[Theatron] " + RENEWAL_REFUSED + ".");
            } else {
                log.warning("[Theatron] Could not renew the server token (" + cause.getMessage()
                    + "); retrying in " + RENEWAL_CHECK_INTERVAL.toHours() + "h.");
            }
        });
    }

    private CompletionStage<java.net.http.WebSocket> openSocket(String token) {
        java.net.http.WebSocket.Builder builder = http.newWebSocketBuilder()
            .connectTimeout(CONNECT_TIMEOUT);
        websocketHeaders(token).forEach(builder::header);
        return builder.buildAsync(URI.create(websocketUrl()), new Handler());
    }

    Map<String, String> websocketHeaders(String token) {
        Map<String, String> headers = new LinkedHashMap<>();
        headers.put("Authorization", "Bearer " + token);
        headers.put(GatewayContract.PROTOCOL_HEADER, String.valueOf(GatewayContract.PROTOCOL_VERSION));
        installationProofSigner.get().ifPresent(signer ->
            headers.putAll(signer.proofHeaders("GET", GatewayContract.PATH, new byte[0])));
        return headers;
    }

    /**
     * {@code http://…} becomes {@code ws://…}, {@code https://…} becomes {@code wss://…}.
     *
     * <p>Derived rather than configured. A second URL in the config file is a second thing
     * for an operator to get wrong, and getting it wrong here means the link silently
     * downgrades from TLS — a mistake nobody would notice from the outside.
     */
    private String websocketUrl() {
        String base = config.engineUrl();
        String lower = base.toLowerCase(Locale.ROOT);
        if (lower.startsWith("https://")) return "wss://" + base.substring(8) + GatewayContract.PATH;
        if (lower.startsWith("http://")) return "ws://" + base.substring(7) + GatewayContract.PATH;
        return base + GatewayContract.PATH;
    }

    // ---- the socket ------------------------------------------------------

    private final class Handler implements java.net.http.WebSocket.Listener {

        /** {@code onText} arrives in fragments; a frame is only complete when {@code last}. */
        private final StringBuilder buffer = new StringBuilder();

        @Override
        public void onOpen(java.net.http.WebSocket webSocket) {
            socket = webSocket;
            attempt = 0;
            // Enqueued the instant the socket is set and before anything else can be, so hello is the
            // first frame the writer sends — the engine expects it first.
            send(helloFrame());
            webSocket.request(1);
        }

        @Override
        public CompletionStage<?> onText(
            java.net.http.WebSocket webSocket, CharSequence data, boolean last) {
            buffer.append(data);
            if (!last) {
                webSocket.request(1);
                return null;
            }
            String raw = buffer.toString();
            buffer.setLength(0);
            try {
                handle(webSocket, Frames.parse(raw));
            } catch (Frames.MalformedFrameException e) {
                log.warning("[Theatron] Ignoring an unreadable frame from the engine: " + e.getMessage());
            }
            webSocket.request(1);
            return null;
        }

        @Override
        public CompletionStage<?> onClose(
            java.net.http.WebSocket webSocket, int statusCode, String reason) {
            socket = null;
            cancel(heartbeatTask);
            cancel(renewalTask);
            onDisconnected(statusCode, reason);
            return null;
        }

        @Override
        public void onError(java.net.http.WebSocket webSocket, Throwable error) {
            socket = null;
            cancel(heartbeatTask);
            cancel(renewalTask);
            scheduleRetry(rootCause(error).getMessage());
        }
    }

    private void handle(java.net.http.WebSocket webSocket, Frames.Frame frame) {
        if (frame.v() != GatewayContract.PROTOCOL_VERSION) {
            // Symmetric with the engine's refusal: never guess at a frame from a protocol
            // we do not know. A shape that happens to parse may mean something else.
            log.severe("[Theatron] The engine sent a v" + frame.v() + " frame; this plugin speaks v"
                + GatewayContract.PROTOCOL_VERSION + ". Update the Theatron jar.");
            webSocket.sendClose(
                GatewayContract.CLOSE_PROTOCOL_VERSION_MISMATCH, "plugin speaks v"
                    + GatewayContract.PROTOCOL_VERSION);
            return;
        }

        switch (frame.type()) {
            case GatewayContract.READY -> onReady(frame.payload());
            case GatewayContract.HEARTBEAT_ACK -> { /* liveness only; nothing to do */ }
            case GatewayContract.ERROR -> log.warning("[Theatron] Engine reported: "
                + Frames.string(frame.payload(), "message", "unknown error"));
            // Everything else goes to the listener — which is where anything Bukkit-shaped
            // is allowed to live (see FrameListener). A type nobody handles is ignored, not
            // fatal: a newer engine may send something this jar predates, and dropping the
            // link over it would make every engine rollout a flag day for every server in
            // the fleet.
            //
            // The listener is called on THIS thread, which is a network thread. That is
            // stated at the interface and repeated here because it is the one detail whose
            // violation produces an intermittent crash rather than a compile error.
            default -> {
                try {
                    listener.onFrame(frame.type(), frame.payload());
                } catch (RuntimeException e) {
                    // A listener must never take the link down with it. Losing one frame is
                    // a character that does not appear; losing the socket is a server that
                    // reads offline in the dashboard for a reason nobody can see.
                    log.log(Level.WARNING,
                        "[Theatron] Listener failed on frame " + frame.type(), e);
                }
            }
        }
    }

    private void onReady(JsonObject payload) {
        // serverName and linkedSince are part of the LINKED state, so they are set BEFORE the
        // transition fires — a StateListener reading serverName must see the new name, not the
        // last one.
        linkedSince = System.currentTimeMillis();
        serverName = Frames.string(payload, "serverName", "(unnamed)");
        int interval = Frames.integer(payload, "heartbeatIntervalSeconds", 30);

        transition(State.LINKED, null);

        log.info("[Theatron] Linked to the engine as \"" + serverName + "\".");

        // Forward the whole ready payload to the listener so the self-updater (sprint 20, ADR-0039)
        // sees the additive pluginUpdate/dependencies fields link.ready carries. Guarded like the
        // default-branch dispatch: a listener must never take the link down with it.
        try {
            listener.onFrame(GatewayContract.READY, payload);
        } catch (RuntimeException e) {
            log.log(Level.WARNING, "[Theatron] Listener failed on link.ready", e);
        }

        cancel(heartbeatTask);
        heartbeatTask = scheduler.scheduleAtFixedRate(
            this::sendHeartbeat, interval, interval, TimeUnit.SECONDS);

        // A server can stay linked longer than its token lives; the connect just checked it.
        cancel(renewalTask);
        long every = RENEWAL_CHECK_INTERVAL.toMillis();
        renewalTask = scheduler.scheduleAtFixedRate(this::renewIfDue, every, every, TimeUnit.MILLISECONDS);
    }

    private void sendHeartbeat() {
        send(heartbeatFrame());
    }

    String heartbeatFrame() {
        return Frames.heartbeat(
            metrics.onlinePlayers(),
            metrics.tps(),
            metrics.heapUsedMb(),
            metrics.heapMaxMb(),
            moduleHealth.get());
    }

    String helloFrame() {
        return Frames.hello(
            pluginVersion.get(),
            minecraftVersion.get(),
            serverBrand.get(),
            metrics.onlinePlayers(),
            moduleHealth.get(),
            localDevelopment.getAsBoolean());
    }

    /**
     * Runs once when THIS client stops because the Engine deactivated the server (close 4003), the only stop that
     * is the Engine's refusal rather than something indistinguishable from an outage. Per client, so a relink never
     * reads another client's close.
     */
    public void onServerDeactivated(Runnable hook) {
        serverDeactivated = java.util.Objects.requireNonNull(hook);
    }

    // Package-private so the lifecycle tests can deliver a close code without a WebSocket server.
    void onDisconnected(int closeCode, String reason) {
        if (!running.get()) return;

        if (GatewayContract.TERMINAL_CLOSE_CODES.contains(closeCode)) {
            stopWith(GatewayContract.explain(closeCode));
            if (closeCode == GatewayContract.CLOSE_SERVER_INACTIVE) {
                try {
                    serverDeactivated.run();
                } catch (RuntimeException e) {
                    log.log(Level.WARNING, "[Theatron] Deactivation hook failed", e);
                }
            }
            return;
        }

        if (closeCode == GatewayContract.CLOSE_UNAUTHORIZED) {
            // Almost always our 30-day token having expired. The next attempt renews it with the
            // installation proof first; if the installation UNDERNEATH is the problem, the renewal
            // is refused and stops for real, which is where that decision belongs. The credential
            // is kept: it is what the renewal presents.
            renewBeforeConnect = true;
            scheduleRetry("the engine refused our server token; renewing it");
            return;
        }

        if (closeCode == GatewayContract.CLOSE_SUPERSEDED) {
            // Two processes are holding the same credential — a second server, a stale
            // container, a forgotten test instance. Each supersedes the other, so an
            // eager reconnect is an infinite ping-pong at full speed between two plugins
            // that both think they are winning.
            supersededRetry();
            return;
        }

        scheduleRetry(GatewayContract.explain(closeCode)
            + (reason == null || reason.isBlank() ? "" : " (" + reason + ")"));
    }

    /**
     * Back off hard, and name the likely cause.
     *
     * <p>The delay does not start from the base: a supersede is not a transient network
     * fault and retrying in two seconds is how the ping-pong sustains itself. The warning
     * matters as much as the delay — "another connection took over" tells an operator
     * nothing, while "two servers may be sharing one Theatron credential" tells them
     * exactly what to go and look at.
     */
    private void supersededRetry() {
        transition(State.RETRYING, "another connection took over this server's link");

        long delay = ThreadLocalRandom.current()
            .nextLong(SUPERSEDED_BACKOFF_MS / 2, SUPERSEDED_BACKOFF_MS + 1);

        log.warning(String.format(
            "[Theatron] Another connection took over this server's link. If you did not "
                + "just restart, TWO SERVERS MAY BE SHARING ONE THEATRON CREDENTIAL — each "
                + "will keep kicking the other off. Reconnecting in %.0fs.",
            delay / 1000.0));

        cancel(retryTask);
        retryTask = scheduler.schedule(this::connect, delay, TimeUnit.MILLISECONDS);
    }

    /**
     * The engine refused to renew the token. Keep the installation, keep trying, but slowly, and
     * say what probably happened: retrying fast cannot help, and a re-link (or a fixed clock)
     * will be picked up by the next attempt without a restart.
     */
    private void refusedRenewalRetry() {
        if (!running.get()) return;
        transition(State.RETRYING, RENEWAL_REFUSED);

        long delay = ThreadLocalRandom.current()
            .nextLong(REFUSED_RENEWAL_BACKOFF_MS / 2, REFUSED_RENEWAL_BACKOFF_MS + 1);

        log.severe(String.format(
            "[Theatron] %s. If this server's clock is wrong, fix it. Retrying in %.0f minutes.",
            RENEWAL_REFUSED, delay / 60_000.0));

        cancel(retryTask);
        retryTask = scheduler.schedule(this::connect, delay, TimeUnit.MILLISECONDS);
    }

    /** Milliseconds until the scheduled reconnect, or -1 when none is scheduled. */
    long retryDelayMillis() {
        ScheduledFuture<?> task = retryTask;
        return task == null || task.isDone() ? -1 : task.getDelay(TimeUnit.MILLISECONDS);
    }

    /**
     * Give up, and say why in words the operator can act on.
     *
     * <p>SEVERE, and phrased as an instruction rather than a diagnosis. This is the
     * message that decides whether someone fixes their install or deletes the jar, and
     * it is the only Theatron UI they have at that moment (ADR-0016: the console is a
     * user interface and gets the care of one).
     */
    private void stopWith(String reason) {
        transition(State.STOPPED, reason);
        running.set(false);
        cancel(heartbeatTask);
        cancel(retryTask);
        cancel(renewalTask);
        log.severe("[Theatron] Link stopped: " + reason
            + ". Run /theatron status once that is sorted.");
    }

    // ---- backoff ---------------------------------------------------------

    private void scheduleRetry(String why) {
        if (!running.get()) return;

        transition(State.RETRYING, why);

        long exponential = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS << Math.min(attempt, 20));
        // Full jitter across the lower half of the window. Without it, a fleet restarted
        // together retries together, forever, in lockstep.
        long delay = ThreadLocalRandom.current().nextLong(exponential / 2, exponential + 1);
        attempt++;

        log.warning(String.format(
            "[Theatron] Link lost (%s). Reconnecting in %.1fs (attempt %d).",
            why == null ? "unknown reason" : why, delay / 1000.0, attempt));

        cancel(retryTask);
        retryTask = scheduler.schedule(this::connect, delay, TimeUnit.MILLISECONDS);
    }

    // ---- state -----------------------------------------------------------

    /**
     * The ONE writer of {@link #state}. Every state change in this class goes through here, so
     * a state added a year from now cannot be set inline and silently skip the notification —
     * there is no other writer to forget. The listener is the whole reason this exists;
     * folding the assignment into one place is what keeps that guarantee cheap.
     *
     * <p>Fields that are part of the new state ({@link #serverName}, {@link #linkedSince}) are
     * set by the caller BEFORE calling this — see {@link #onReady} — so the listener reads a
     * consistent snapshot.
     *
     * <h2>Threading</h2>
     *
     * <p>Runs on whatever thread changed the state: a network thread (open/ready/close) or the
     * reconnect {@link #scheduler}. Never the main thread. The {@link StateListener} contract
     * says so; every implementation hops to the main thread itself.
     *
     * <p><b>A listener must never take the link down with it</b> — the same rule frame dispatch
     * follows, for the same reason: losing a notification is a message that does not appear;
     * an exception escaping here would abort a reconnect or a shutdown mid-flight.
     */
    private void transition(State next, String error) {
        this.state = next;
        this.lastError = error;
        try {
            stateListener.onState(next, error, serverName);
        } catch (RuntimeException e) {
            log.log(Level.WARNING, "[Theatron] State listener failed on " + next, e);
        }
    }

    // ---- status ----------------------------------------------------------

    public State state() {
        return state;
    }

    public String lastError() {
        return lastError;
    }

    public String serverName() {
        return serverName;
    }

    public String engineUrl() {
        return config.engineUrl();
    }

    /** Seconds the current link has been up, or 0 when it is not up. */
    public long linkedForSeconds() {
        return state == State.LINKED && linkedSince > 0
            ? (System.currentTimeMillis() - linkedSince) / 1000
            : 0;
    }

    /**
     * Send an already-encoded frame, if the link is up.
     *
     * <p>Encoding lives in {@link Frames} and the socket lives here, so a caller that wants
     * to answer the engine builds its frame there and hands the string over.
     *
     * <p><b>A no-op when not linked, and deliberately silent about it.</b> Every current
     * caller is replying to something the engine sent, so "not linked" means the socket
     * closed between the request and the answer — an outcome the engine already models
     * (the server is offline). Throwing would ask each call site to handle a normal event.
     */
    public void send(String encodedFrame) {
        if (socket == null) return; // not linked; a control frame is always a reply, so this is the modelled "offline"
        sendLock.lock();
        try {
            controlQueue.addLast(encodedFrame);
            sendReady.signal();
        } finally {
            sendLock.unlock();
        }
    }

    /** Queue a complete viewport response as one replaceable, bounded unit. */
    public void sendMapBatch(String replacementKey, List<String> encodedFrames) {
        sendMapBatch(replacementKey, encodedFrames, MapBatchDelivery.noop());
    }

    /**
     * Queue one complete response. The delivery callback is invoked outside the queue lock, so a
     * module may schedule its bounded retry without coupling to the sender thread.
     */
    public boolean sendMapBatch(
        String replacementKey, List<String> encodedFrames,
        com.apeyron.theatron.api.MapBatchDelivery delivery
    ) {
        com.apeyron.theatron.api.MapBatchDelivery safeDelivery = delivery == null
            ? com.apeyron.theatron.api.MapBatchDelivery.noop()
            : delivery;
        if (socket == null) {
            MapBatch.rejected(safeDelivery, "link is not connected").drainDelivery(log);
            return false;
        }
        MapBatch batch = MapBatch.of(replacementKey, encodedFrames, safeDelivery);
        if (batch == null) {
            log.fine("[Theatron] Rejected an oversized map viewport batch before enqueueing it.");
            MapBatch.rejected(safeDelivery, "map viewport exceeds transport limit").drainDelivery(log);
            return false;
        }
        if (batch.encodedBytes > MAX_MAP_BATCH_BYTES) {
            log.fine("[Theatron] Rejected an oversized map viewport batch before enqueueing it.");
            batch.recordRejected("map viewport exceeds transport limit");
            batch.drainDelivery(log);
            return false;
        }
        java.util.ArrayList<MapBatch> discarded = new java.util.ArrayList<>();
        sendLock.lock();
        try {
            MapBatch previous = mapQueue.remove(replacementKey);
            if (previous != null) {
                queuedMapBytes -= previous.encodedBytes;
                previous.recordDiscarded();
                discarded.add(previous);
            }
            batch.recordAccepted();
            mapQueue.put(replacementKey, batch);
            queuedMapBytes += batch.encodedBytes;
            while (mapQueue.size() > MAX_QUEUED_MAP_BATCHES || queuedMapBytes > MAX_QUEUED_MAP_BYTES) {
                var iterator = mapQueue.entrySet().iterator();
                MapBatch dropped = iterator.next().getValue();
                iterator.remove();
                queuedMapBytes -= dropped.encodedBytes;
                dropped.recordDiscarded();
                discarded.add(dropped);
                if (droppedMapBatches++ == 0) {
                    log.fine("[Theatron] map viewport queue full; shedding oldest complete responses "
                        + "(a slow link).");
                }
            }
        } finally {
            sendLock.unlock();
        }
        // Lifecycle transitions are recorded while holding sendLock, before queue visibility.
        // Per-batch drains run afterwards, outside it, and cannot reverse accepted → terminal.
        batch.drainDelivery(log);
        for (MapBatch dropped : discarded) dropped.drainDelivery(log);
        sendLock.lock();
        try { sendReady.signal(); }
        finally { sendLock.unlock(); }
        return true;
    }

    // ---- plumbing --------------------------------------------------------

    /** The single writer thread: control frames first, then complete map batches, one send at a time. */
    private void drainOutbound() {
        while (sending) {
            OutboundFrame outbound = takeOutbound();
            if (outbound == null) {
                continue; // woken for shutdown, or a spurious wakeup
            }
            var ws = socket;
            if (ws == null) {
                discardActiveBatch(outbound.mapBatch);
                continue; // link dropped between queue and send; a resync refills it on reconnect
            }
            try {
                // .join() holds this thread until the frame is on the wire, so the next sendText never
                // races the previous one's still-pending CompletableFuture.
                ws.sendText(outbound.frame, true).join();
                if (outbound.finalMapFrame) completeActiveBatch(outbound.mapBatch);
            } catch (Throwable e) {
                // A failed partial write must become retryable too: completion cannot be claimed.
                discardActiveBatch(outbound.mapBatch);
                log.log(Level.FINE, "[Theatron] Failed to send a frame", e);
            }
        }
    }

    /** Block until a frame is available; controls are considered again before every map batch frame. */
    private OutboundFrame takeOutbound() {
        sendLock.lock();
        try {
            while (sending && controlQueue.isEmpty() && activeMapBatch == null && mapQueue.isEmpty()) {
                sendReady.await();
            }
            if (!sending) {
                return null;
            }
            if (!controlQueue.isEmpty()) {
                return new OutboundFrame(controlQueue.pollFirst(), null, false);
            }
            if (activeMapBatch == null) {
                var iterator = mapQueue.entrySet().iterator();
                Map.Entry<String, MapBatch> eldest = iterator.next();
                activeMapBatch = eldest.getValue();
                activeMapFrameIndex = 0;
                iterator.remove();
                queuedMapBytes -= activeMapBatch.encodedBytes;
            }
            MapBatch mapBatch = activeMapBatch;
            String frame = mapBatch.frames.get(activeMapFrameIndex++);
            boolean finalMapFrame = activeMapFrameIndex == activeMapBatch.frames.size();
            return new OutboundFrame(frame, mapBatch, finalMapFrame);
        } catch (InterruptedException ie) {
            Thread.currentThread().interrupt();
            return null;
        } finally {
            sendLock.unlock();
        }
    }

    private record OutboundFrame(String frame, MapBatch mapBatch, boolean finalMapFrame) {}

    /** Records terminal state while the batch is still the active queue-owned response. */
    private void completeActiveBatch(MapBatch batch) {
        if (batch == null) return;
        sendLock.lock();
        try {
            if (activeMapBatch != batch) return;
            batch.recordSent();
            activeMapBatch = null;
            activeMapFrameIndex = 0;
            sendReady.signal();
        } finally {
            sendLock.unlock();
        }
        batch.drainDelivery(log);
    }

    /** A writer failure makes the entire atomic batch retryable; never claim partial success. */
    private void discardActiveBatch(MapBatch batch) {
        if (batch == null) return;
        sendLock.lock();
        try {
            if (activeMapBatch != batch) return;
            batch.recordDiscarded();
            activeMapBatch = null;
            activeMapFrameIndex = 0;
            sendReady.signal();
        } finally {
            sendLock.unlock();
        }
        batch.drainDelivery(log);
    }

    private static void cancel(ScheduledFuture<?> task) {
        if (task != null) task.cancel(false);
    }

    private static Throwable rootCause(Throwable t) {
        Throwable cause = t;
        while (cause.getCause() != null && cause.getCause() != cause) cause = cause.getCause();
        return cause;
    }

    private static final class MapBatch {
        private List<String> frames;
        final long encodedBytes;
        private com.apeyron.theatron.api.MapBatchDelivery delivery;
        private boolean acceptedRecorded;
        private boolean acceptedDelivered;
        private Terminal terminal;
        private boolean terminalDelivered;
        private boolean draining;

        private enum Terminal { SENT, DISCARDED, REJECTED }

        private MapBatch(List<String> frames, long encodedBytes,
            com.apeyron.theatron.api.MapBatchDelivery delivery) {
            this.frames = frames;
            this.encodedBytes = encodedBytes;
            this.delivery = delivery;
        }

        static MapBatch rejected(com.apeyron.theatron.api.MapBatchDelivery delivery, String reason) {
            MapBatch batch = new MapBatch(List.of(), 0, delivery);
            batch.recordRejected(reason);
            return batch;
        }

        synchronized void recordAccepted() { acceptedRecorded = true; }
        synchronized void recordSent() { recordTerminal(Terminal.SENT); }
        synchronized void recordDiscarded() { recordTerminal(Terminal.DISCARDED); }
        synchronized void recordRejected(String reason) {
            if (terminal == null) {
                terminal = Terminal.REJECTED;
                rejectionReason = reason;
            }
        }
        private String rejectionReason;
        private synchronized void recordTerminal(Terminal next) {
            if (terminal == null) terminal = next;
        }

        /** Tiny two-event state machine: accepted plus exactly one terminal event. */
        void drainDelivery(Logger log) {
            synchronized (this) {
                if (draining) return;
                draining = true;
            }
            while (true) {
                Terminal event;
                com.apeyron.theatron.api.MapBatchDelivery target;
                String reason;
                synchronized (this) {
                    if (acceptedRecorded && !acceptedDelivered) {
                        acceptedDelivered = true;
                        event = null;
                    } else if (terminal != null && !terminalDelivered) {
                        terminalDelivered = true;
                        event = terminal;
                    } else {
                        draining = false;
                        return;
                    }
                    target = delivery;
                    reason = rejectionReason;
                }
                try {
                    if (event == null) target.accepted();
                    else if (event == Terminal.SENT) target.sent();
                    else if (event == Terminal.DISCARDED) target.discarded();
                    else target.rejected(reason);
                } catch (RuntimeException e) {
                    log.log(Level.FINE, "[Theatron] Map batch delivery callback failed", e);
                }
                if (event != null) {
                    synchronized (this) {
                        // Queue/active ownership ended before terminal recording; release its list
                        // and callback capture immediately after the terminal callback returns.
                        frames = List.of();
                        delivery = com.apeyron.theatron.api.MapBatchDelivery.noop();
                    }
                }
            }
        }

        static MapBatch of(String replacementKey, List<String> frames,
            com.apeyron.theatron.api.MapBatchDelivery delivery) {
            if (replacementKey == null || frames == null || frames.isEmpty()) return null;
            List<String> copy = List.copyOf(frames);
            long bytes = 0;
            for (String frame : copy) {
                int frameBytes = frame.getBytes(java.nio.charset.StandardCharsets.UTF_8).length;
                if (frameBytes > com.apeyron.theatron.api.MapViewportTransportLimits.MAX_FRAME_BYTES) {
                    return null;
                }
                bytes += frameBytes;
                if (bytes < 0) return null;
            }
            return new MapBatch(copy, bytes,
                delivery == null ? com.apeyron.theatron.api.MapBatchDelivery.noop() : delivery);
        }
    }

    /** The engine refused the token renewal: retried, but only on {@link #REFUSED_RENEWAL_BACKOFF_MS}. */
    private static final class RenewalRefusedException extends RuntimeException {
        RenewalRefusedException() {
            super(RENEWAL_REFUSED);
        }
    }

    /** A failure that retrying cannot fix. */
    private static final class TerminalLinkException extends RuntimeException {
        TerminalLinkException(String message) {
            super(message);
        }
    }
}
