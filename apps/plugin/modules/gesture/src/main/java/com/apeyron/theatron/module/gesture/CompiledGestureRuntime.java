package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.gesture.GestureHandle;
import com.apeyron.theatron.api.gesture.GestureHandles;
import com.apeyron.theatron.api.gesture.GestureOutcome;
import com.apeyron.theatron.api.gesture.GestureProvider;
import com.apeyron.theatron.api.gesture.GestureRequest;
import com.apeyron.theatron.api.gesture.NpcRenderTargetProvider;
import com.apeyron.theatron.api.gesture.RenderTarget;
import com.apeyron.theatron.api.gesture.ViewPolicy;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.LongSupplier;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerResourcePackStatusEvent;

final class CompiledGestureRuntime implements GestureProvider, Listener, AutoCloseable {
    /** Why a Gesture was not played, counted per reason and logged rate-limited. */
    enum Refusal {
        NOT_MAIN_THREAD("not-main-thread"),
        NO_PACK("no-pack"),
        INVALID_REQUEST("invalid-request"),
        UNKNOWN_GESTURE("unknown-gesture"),
        SKIN_UNAVAILABLE("skin-unavailable"),
        AUDIENCE_CONFLICT("audience-conflict"),
        LOWER_PRIORITY("lower-priority"),
        CAPACITY("capacity"),
        TARGET_UNAVAILABLE("target-unavailable"),
        /** A Player Gesture asked for while the active publication froze player emotes off (ADR-0116 §6). */
        PLAYER_EMOTES_DISABLED("player-emotes-disabled");

        final String key;
        Refusal(String key) { this.key = key; }
    }

    private final GestureLimits limits;
    private final ModuleContext context;
    private final GestureRenderTransport packets;
    private final GestureAudience audience;
    private final LongSupplier clock;
    private final GestureEffectPort effects;
    private final GestureSkins skins;
    private final PlayerTargets players;
    private final Map<Long, Session> sessions = new LinkedHashMap<>();
    private final Map<UUID, UUID> ready = new HashMap<>();
    private final Map<ProjectionKey, CompiledProjection> retiring = new HashMap<>();
    private final Map<Refusal, AtomicLong> refusals = new ConcurrentHashMap<>();
    private GestureAssets assets;
    private long sequence;
    private long tick;
    private boolean closed;
    private boolean transitioning;
    void beginTransition() { transitioning = true; }
    void endTransition() { transitioning = false; }
    private long evaluations;
    private long dirtyBones;
    /** NPC and Player Gestures are counted apart, as they are admitted against separate budgets (ADR-0112). */
    record Metrics(int npcSessions, int npcProjections, int playerSessions, int playerProjections, int suspended, int retiring,
        long evaluations, long dirtyBones) { }
    Metrics metrics() {
        int suspended = 0, npcSessions = 0, npcProjections = 0, playerSessions = 0, playerProjections = 0;
        for (var session : sessions.values()) {
            if (session.suspendedBy != null) suspended++;
            if (session.player) { playerSessions++; playerProjections += session.projections.size(); }
            else { npcSessions++; npcProjections += session.projections.size(); }
        }
        return new Metrics(npcSessions, npcProjections, playerSessions, playerProjections, suspended, retiring.size(),
            evaluations, dirtyBones);
    }
    /** Refusals since enable, per reason; reasons never refused are absent. */
    Map<Refusal, Long> refusals() {
        Map<Refusal, Long> result = new EnumMap<>(Refusal.class);
        refusals.forEach((reason, count) -> result.put(reason, count.get()));
        return result;
    }
    GestureLimits limits() { return limits; }
    private long now() { return clock.getAsLong(); }

    /**
     * Whether the active publication froze player emotes on (ADR-0116 §6), counting and logging a
     * refusal when not. With no pack active it answers true: the request is then refused, and
     * counted, as NO_PACK.
     */
    boolean admitsPlayerEmotes() {
        if (assets == null || assets.playerEmotes()) return true;
        count(Refusal.PLAYER_EMOTES_DISABLED, "The active publication froze player emotes off");
        return false;
    }

    /** The clips {@code /theatron emote} suggests: none while no pack is active or emotes are frozen off. */
    java.util.Set<String> emoteClips() {
        return assets == null || !assets.playerEmotes() ? java.util.Set.of() : assets.clips().keySet();
    }

    CompiledGestureRuntime(ModuleContext context, CompiledGesturePackets packets, GestureSkins skins) {
        this(context, packets, GestureAudience.bukkit(), () -> System.nanoTime() / 1_000_000, GestureEffectPort.bukkit(),
            skins, PlayerTargets.bukkit());
    }

    CompiledGestureRuntime(ModuleContext context, GestureRenderTransport packets, GestureAudience audience, LongSupplier clock,
        GestureEffectPort effects, GestureSkins skins, PlayerTargets players) {
        this.context = context;
        this.packets = packets;
        this.audience = audience;
        this.clock = clock;
        this.effects = effects;
        this.skins = skins;
        this.players = players;
        this.limits = GestureLimits.read(context.config());
    }

    GestureAssets assets() { return assets; }
    void publish(GestureAssets next) { assets = next; }
    void retirePrevious(GestureAssets previous) {
        clearSessions();
        if (assets == null) ready.clear();
        else if (previous == null || !previous.packId().equals(assets.packId())) ready.values().removeIf(pack -> !pack.equals(assets.packId()));
    }

    @Override public GestureOutcome request(GestureRequest request) {
        if (!audience.primaryThread())
            return refuse(Refusal.NOT_MAIN_THREAD, GestureOutcome.Status.REFUSED_RENDERER_UNAVAILABLE, "Gesture requests require the main thread");
        if (closed || transitioning || assets == null)
            return refuse(Refusal.NO_PACK, GestureOutcome.Status.REFUSED_RENDERER_UNAVAILABLE, "No compiled Gesture pack is active");
        if (request == null || request.target() == null || request.viewPolicy() == null || request.playback() == null
            || request.participants().stream().anyMatch(java.util.Objects::isNull)
            || request.viewPolicy() != ViewPolicy.TRACKING && request.participants().isEmpty()
            || request.viewPolicy() == ViewPolicy.TRACKING && !request.participants().isEmpty())
            return refuse(Refusal.INVALID_REQUEST, GestureOutcome.Status.REFUSED_RENDERER_UNAVAILABLE, "Gesture request is incomplete");
        CompiledGesture clip = request.gestureId() == null ? null : assets.clips().get(request.gestureId());
        if (clip == null)
            return refuse(Refusal.UNKNOWN_GESTURE, GestureOutcome.Status.REFUSED_UNKNOWN_GESTURE, "Gesture clip is not in the active clip set");
        if (request.target().skin().isEmpty())
            return refuse(Refusal.SKIN_UNAVAILABLE, GestureOutcome.Status.REFUSED_RENDERER_UNAVAILABLE,
                "Gesture target " + request.target().subject() + " wears no Mojang skin");
        Session active = null;
        int queued = 0;
        for (var existing : sessions.values()) {
            if (!existing.target.subject().id().equals(request.target().subject().id())) continue;
            boolean sameAudience = sameAudience(existing.request, request);
            boolean overlap = sameAudience || existing.request.viewPolicy() == ViewPolicy.TRACKING || request.viewPolicy() == ViewPolicy.TRACKING
                || !java.util.Collections.disjoint(existing.request.participants(), request.participants());
            if (overlap && !sameAudience)
                return refuse(Refusal.AUDIENCE_CONFLICT, GestureOutcome.Status.REFUSED_RENDERER_UNAVAILABLE, "Conflicting projection audience");
            if (!sameAudience) continue;
            if (existing.queued) queued++;
            else if (existing.suspendedBy == null) active = existing;
        }
        var interruption = request.playback().interruption();
        if (active != null && interruption == GestureRequest.Interruption.IGNORE_LOWER_PRIORITY
            && request.playback().priority() < active.request.playback().priority())
            return refuse(Refusal.LOWER_PRIORITY, GestureOutcome.Status.REFUSED_LOWER_PRIORITY, "Lower priority");
        if (active != null && interruption == GestureRequest.Interruption.QUEUE && queued >= limits.queuedPerAudience())
            return refuse(Refusal.CAPACITY, GestureOutcome.Status.REFUSED_CAPACITY, "Gesture queue full");
        // A replacement ends the Gesture it replaces and takes its projections over, so it needs no free slot.
        boolean replacing = active != null
            && (interruption == GestureRequest.Interruption.REPLACE || interruption == GestureRequest.Interruption.IGNORE_LOWER_PRIORITY);
        boolean player = request.target().subject() instanceof RenderTarget.Player;
        if (!replacing && (sessionCount(player) >= sessionBudget(player) || retiring.size() >= projectionBudget(player)))
            return refuse(Refusal.CAPACITY, GestureOutcome.Status.REFUSED_CAPACITY, "Gesture capacity exhausted");
        Session session = new Session(++sequence, request, assets, clip);
        if (active != null) {
            if (interruption == GestureRequest.Interruption.QUEUE) session.queued = true;
            else interrupt(active, session, interruption == GestureRequest.Interruption.SUSPEND);
        }
        sessions.put(session.id, session);
        return new GestureOutcome(session.queued ? GestureOutcome.Status.QUEUED : GestureOutcome.Status.STARTED, session, "");
    }

    /**
     * The new session takes over the active one's projections and crossfades from its pose. A
     * Gesture the active one was suspending stays suspended, now under the new session. With
     * {@code suspend} and nothing suspended yet, the active session is paused instead of ended.
     */
    private void interrupt(Session active, Session next, boolean suspend) {
        if (sameProjectionBinding(active, next)) {
            next.projections.putAll(active.projections);
            active.projections.clear();
            if (active.pose != null) next.crossfade = active.pose.clone();
            next.dressed = active.dressed;
        }
        Session paused = active.suspended;
        if (paused != null) {
            active.suspended = null;
            paused.suspendedBy = next;
            next.suspended = paused;
        }
        if (suspend && paused == null && !active.closing) {
            // A paused Gesture holds no projection; any it kept belonged to a stale target binding.
            for (var projection : active.projections.values()) retire(projection);
            active.projections.clear();
            active.clock.pause(now());
            active.suspendedBy = next;
            next.suspended = active;
        } else active.terminate();
    }

    /** Counts a refusal for the diagnostics and logs it rate-limited (first, then at powers of two). */
    GestureOutcome refuse(Refusal reason, GestureOutcome.Status status, String detail) {
        count(reason, detail);
        return new GestureOutcome(status, GestureHandles.refused(), detail);
    }

    /** Counts a refusal and logs it rate-limited: the 1st, 2nd, 4th, 8th… of each reason. */
    private void count(Refusal reason, String detail) {
        long count = refusals.computeIfAbsent(reason, key -> new AtomicLong()).incrementAndGet();
        if ((count & (count - 1)) == 0)
            context.logger().warning("Gesture refused (" + reason.key + "): " + detail + "; total=" + count);
    }

    void tick() {
        if (closed || transitioning) return;
        update();
    }

    private static boolean sameAudience(GestureRequest left, GestureRequest right) {
        return left.viewPolicy() == right.viewPolicy() && left.participants().equals(right.participants());
    }

    private static boolean sameProjectionBinding(Session previous, Session next) {
        var left = previous.target; var right = next.target;
        return previous.assets == next.assets && left.generation() == right.generation()
            && left.entityId().equals(right.entityId()) && left.entityNetworkId() == right.entityNetworkId()
            && left.world().equals(right.world()) && left.skin().equals(right.skin());
    }

    private void update() {
        tick++;
        for (var projection : List.copyOf(retiring.values())) retire(projection);
        for (Session session : List.copyOf(sessions.values())) {
            if (session.terminal()) continue;
            if (session.assets != assets) { session.terminate(); continue; }
            if (session.suspendedBy != null) continue;
            if (session.queued) {
                if (now() - session.created > Math.min(limits.durationMs(), session.request.playback().maximumDurationMs())) { session.terminate(); continue; }
                boolean waiting = false;
                for (var other : sessions.values()) {
                    if (other != session && !other.queued && other.target.subject().id().equals(session.target.subject().id())
                        && sameAudience(other.request, session.request)) { waiting = true; break; }
                }
                if (waiting) continue;
                session.queued = false;
                session.clock = session.newClock();
            }
            session.clock.update(now());
            if (session.clock.completed()) { session.terminate(); continue; }
            refresh(session);
            if (session.terminal()) continue;
            dress(session);
            if (session.terminal()) continue;
            reconcile(session);
        }
    }

    private void refresh(Session session) {
        if (session.resolving) {
            if (now() - session.resolveStarted > 5000) session.terminate();
            return;
        }
        switch (session.target.subject()) {
            // Every tick, so a teleport or world change re-anchors the session before its next pose.
            case RenderTarget.Player player -> recapture(session, player);
            case RenderTarget.Npc npc -> { if (!session.verified || tick % 2 == 0) resolve(session, npc); }
        }
    }

    /**
     * A player is captured on the main thread, never resolved through the NPC render targets. As in
     * BetterModel, walking, riding, teleports and world changes keep a Player Gesture (ADR-0112); death
     * and quit leave nothing to capture and end it. A projection is leased to the world and entity it
     * was spawned on, so a new world or entity retires them all and the next reconcile spawns them
     * again, mounted, for the performer and whoever tracks them there.
     */
    private void recapture(Session session, RenderTarget.Player player) {
        var next = players.capture(player.playerId()).orElse(null);
        if (next == null || !next.skin().equals(session.target.skin())) {
            session.terminate();
            return;
        }
        if (!next.world().equals(session.target.world()) || next.entityNetworkId() != session.target.entityNetworkId()) {
            for (var projection : session.projections.values()) retire(projection);
            session.projections.clear();
        }
        session.target = next;
        session.verified = true;
    }

    private void resolve(Session session, RenderTarget.Npc npc) {
        var provider = context.capabilities().find(NpcRenderTargetProvider.CAPABILITY).orElse(null);
        if (provider == null) { session.terminate(); return; }
        session.resolving = true;
        session.resolveStarted = now();
        try {
            provider.resolve(npc.placementKey()).whenComplete((result, failure) -> context.mainThread().execute(() -> {
                session.resolving = false;
                if (sessions.get(session.id) != session) return;
                if (failure != null || result == null || result.target().isEmpty()
                    || context.capabilities().find(NpcRenderTargetProvider.CAPABILITY).orElse(null) != provider) {
                    session.terminate();
                    return;
                }
                var next = result.target().orElseThrow();
                if (!next.subject().equals(npc) || next.generation() != session.target.generation()
                    || !next.world().equals(session.target.world()) || !next.skin().equals(session.target.skin())) {
                    session.terminate();
                    return;
                }
                session.target = next;
                session.verified = true;
            }));
        } catch (RuntimeException failure) { session.terminate(); }
    }

    /** Dresses the session's target in its own skin once, off the main thread (ADR-0112). */
    private void dress(Session session) {
        if (session.dressed != null) return;
        if (session.dressing) {
            if (now() - session.dressStarted > 10_000) skinUnavailable(session, skinFailure(session, "download timed out"));
            return;
        }
        session.dressing = true;
        session.dressStarted = now();
        try {
            skins.dress(session.target.skin().orElseThrow(), session.assets.skinIndex()).whenComplete((dressed, failure) ->
                context.mainThread().execute(() -> {
                    session.dressing = false;
                    if (sessions.get(session.id) != session) return;
                    if (failure != null || dressed == null) skinUnavailable(session, skinFailure(session, cause(failure)));
                    else session.dressed = dressed;
                }));
        } catch (RuntimeException failure) { skinUnavailable(session, skinFailure(session, cause(failure))); }
    }

    /** Names the target, its texture and the cause, so an author can tell which skin to change. */
    private static String skinFailure(Session session, String cause) {
        var skin = session.target.skin();
        return "Gesture skin cannot be read for " + session.target.subject()
            + (skin.isPresent() ? " (texture " + skin.get().textureId() + ")" : "") + ": " + cause;
    }

    private static String cause(Throwable failure) {
        if (failure == null) return "no skin colors";
        while ((failure instanceof java.util.concurrent.CompletionException || failure instanceof java.util.concurrent.ExecutionException)
            && failure.getCause() != null) failure = failure.getCause();
        return failure.getMessage() == null ? failure.getClass().getSimpleName() : failure.getMessage();
    }

    private void skinUnavailable(Session session, String detail) {
        refuse(Refusal.SKIN_UNAVAILABLE, GestureOutcome.Status.REFUSED_RENDERER_UNAVAILABLE, detail);
        session.terminate();
    }

    private void reconcile(Session session) {
        if (!session.verified || session.dressed == null) return;
        if (!audience.current(session.target)) { session.terminate(); return; }
        Set<UUID> candidates = new HashSet<>(audience.trackers(session.target));
        // A performer sees their own Player Gesture in third person (ADR-0112).
        if (session.target.subject() instanceof RenderTarget.Player performer) candidates.add(performer.playerId());
        Set<UUID> eligible = new HashSet<>();
        for (UUID id : candidates) {
            if (session.assets.packId().equals(ready.get(id)) && audience.connected(id)
                && (session.request.viewPolicy() == ViewPolicy.TRACKING || session.request.participants().contains(id))) eligible.add(id);
        }
        for (UUID viewer : Set.copyOf(session.projections.keySet())) {
            if (!eligible.contains(viewer)) retire(session.projections.remove(viewer));
        }
        if (projectionCount(session.player) - session.projections.size() + eligible.size() > projectionBudget(session.player)) {
            session.terminate();
            return;
        }
        if (eligible.isEmpty()) { session.previousMarkerTime = session.clock.elapsedMs(); return; }
        long elapsed = session.clock.elapsedMs();
        double[] evaluated = session.evaluator.sample(elapsed, session.clock.mode(), session.clock.weight(),
            session.target.bodyOrientation().headYaw() - session.target.bodyOrientation().bodyYaw(), session.target.bodyOrientation().headPitch());
        evaluations++;
        dirtyBones += session.evaluator.dirtyBones();
        System.arraycopy(evaluated, 0, session.renderPose, 0, evaluated.length);
        double[] pose = session.renderPose;
        if (session.crossfade != null) {
            int blend = session.clip.blendInMs();
            double ratio = blend == 0 ? 1 : Math.min(1, (double) (elapsed - session.crossfadeFrom) / blend);
            crossfade(session.crossfade, pose, ratio);
            if (ratio == 1) session.crossfade = null;
        }
        session.pose = pose;
        for (UUID viewer : eligible) {
            var projection = session.projections.get(viewer);
            try {
                if (projection == null) {
                    if (projectionCount(session.player) >= projectionBudget(session.player)
                        || owned(session.target.subject().id(), viewer)) continue;
                    long generation = ++sequence;
                    ProjectionKey key = new ProjectionKey(session.id, session.id, session.target.subject().id(), session.target.generation(),
                        viewer, generation, generation, generation);
                    projection = packets.allocate(key, session.target);
                    session.projections.put(viewer, projection);
                    packets.spawn(projection, session.target, session.dressed, pose);
                } else packets.pose(projection, session.target, pose);
            } catch (RuntimeException failure) {
                if (projection != null) retire(projection);
                session.projections.remove(viewer);
                ready.remove(viewer);
                // The message names the violated bound (generation, lease, transform); operators
                // cannot diagnose a bare class name during the live gate.
                context.logger().warning("Gesture projection refused: " + failure.getClass().getSimpleName()
                    + (failure.getMessage() == null ? "" : ": " + failure.getMessage()));
            }
        }
        long previous = session.previousMarkerTime;
        session.previousMarkerTime = elapsed;
        session.clip.markers().crossed(previous, elapsed, session.clock.mode(), (marker, cycle) -> {
            for (UUID viewer : session.projections.keySet()) {
                try { effects.emit(viewer, session.target, marker, session.id + ":" + marker.index() + ":" + cycle + ":" + viewer); }
                catch (RuntimeException failure) { context.logger().warning("Gesture marker rejected: " + marker.resource()); }
            }
        });
    }

    /** NPC and Player Gestures are admitted against separate budgets, so a busy lobby never starves a story (ADR-0112). */
    private int sessionBudget(boolean player) { return player ? limits.playerSessions() : limits.sessions(); }
    private int projectionBudget(boolean player) { return player ? limits.playerProjections() : limits.projections(); }
    private int sessionCount(boolean player) {
        int count = 0;
        for (var session : sessions.values()) if (session.player == player) count++;
        return count;
    }
    /** A projection whose cleanup is being retried belongs to no Gesture any more, so it weighs on both budgets. */
    private int projectionCount(boolean player) {
        int count = retiring.size();
        for (var session : sessions.values()) if (session.player == player) count += session.projections.size();
        return count;
    }

    private boolean owned(UUID subject, UUID viewer) {
        for (var key : retiring.keySet()) if (key.subjectId().equals(subject) && key.viewerId().equals(viewer)) return true;
        for (var session : sessions.values()) if (session.target.subject().id().equals(subject) && session.projections.containsKey(viewer)) return true;
        return false;
    }

    private void retire(CompiledProjection projection) {
        retiring.put(projection.key, projection);
        try {
            packets.destroy(projection, audience.connected(projection.key.viewerId()));
            retiring.remove(projection.key);
        } catch (RuntimeException ignored) { }
    }

    @EventHandler public void packStatus(PlayerResourcePackStatusEvent event) {
        packStatus(event.getID(), event.getPlayer().getUniqueId(), event.getStatus() == PlayerResourcePackStatusEvent.Status.SUCCESSFULLY_LOADED);
    }
    void packStatus(UUID pack, UUID viewer, boolean loaded) {
        if (assets == null || !assets.packId().equals(pack)) return;
        if (loaded) ready.put(viewer, pack);
        else { ready.remove(viewer); dropViewer(viewer); }
    }
    @EventHandler public void quit(PlayerQuitEvent event) { ready.remove(event.getPlayer().getUniqueId()); dropViewer(event.getPlayer().getUniqueId()); }
    @EventHandler public void world(PlayerChangedWorldEvent event) { dropViewer(event.getPlayer().getUniqueId()); }
    private void dropViewer(UUID viewer) {
        for (var session : List.copyOf(sessions.values())) {
            var projection = session.projections.remove(viewer);
            if (projection != null) retire(projection);
        }
    }
    void clearSessions() { for (var session : List.copyOf(sessions.values())) session.terminate(); }
    /** Ends every NPC Gesture when the NPC render targets go away; Player Gestures never depended on them. */
    void clearNpcSessions() {
        for (var session : List.copyOf(sessions.values())) if (session.target.subject() instanceof RenderTarget.Npc) session.terminate();
    }
    @Override public void close() {
        closed = true;
        clearSessions();
        for (var projection : List.copyOf(retiring.values())) retire(projection);
        ready.clear();
        for (var projection : List.copyOf(retiring.values())) {
            try {
                packets.disconnect(projection.key.viewerId());
                packets.destroy(projection, false);
                retiring.remove(projection.key);
            } catch (RuntimeException failure) {
                context.logger().severe("Gesture shutdown could not confirm viewer cleanup: " + projection.key.viewerId());
            }
        }
        assets = null;
    }

    static void crossfade(double[] from, double[] to, double ratio) {
        for (int bone = 0; bone < CompiledGesture.BONES.size(); bone++) {
            int offset = bone * CompiledGesture.STRIDE;
            double dot = 0;
            for (int c = 3; c < 7; c++) dot += from[offset + c] * to[offset + c];
            for (int c = 0; c < CompiledGesture.STRIDE; c++) {
                double start = c >= 3 && c < 7 && dot < 0 ? -from[offset + c] : from[offset + c];
                to[offset + c] = start + (to[offset + c] - start) * ratio;
            }
            double norm = 0;
            for (int c = 3; c < 7; c++) norm += to[offset + c] * to[offset + c];
            double scale = 1 / Math.sqrt(norm);
            for (int c = 3; c < 7; c++) to[offset + c] *= scale;
        }
    }

    private final class Session implements GestureHandle {
        final long id;
        final GestureRequest request;
        final GestureAssets assets;
        /** The requested clip: its duration, loop, markers and blends drive this session. */
        final CompiledGesture clip;
        /** Admitted against the Player Gesture budget rather than the NPC one. */
        final boolean player;
        final CompiledGesture.Evaluator evaluator;
        final long created = now();
        GesturePlaybackClock clock;
        boolean queued;
        /** Closed by its owner and blending out; never worth pausing. */
        boolean closing;
        double[] crossfade;
        /** Playback time at which {@link #crossfade} started. */
        long crossfadeFrom;
        double[] pose;
        long previousMarkerTime = -1;
        final double[] renderPose = new double[CompiledGesture.BONES.size() * CompiledGesture.STRIDE];
        final Map<UUID, CompiledProjection> projections = new HashMap<>();
        /** The paused Gesture this session suspends, resumed when this one ends. */
        Session suspended;
        /** While non-null this session is paused under that suspending session. */
        Session suspendedBy;
        RenderTarget target;
        boolean resolving;
        boolean verified;
        long resolveStarted;
        /** The target's skin sampled through the active UV index; nothing renders until it is ready. */
        List<SkinIndex.Dressed> dressed;
        boolean dressing;
        long dressStarted;
        private Status status = Status.ACTIVE;
        Session(long id, GestureRequest request, GestureAssets assets, CompiledGesture clip) {
            this.id = id; this.request = request; this.assets = assets; this.clip = clip; this.target = request.target();
            player = target.subject() instanceof RenderTarget.Player;
            evaluator = clip.evaluator();
            clock = newClock();
        }
        GesturePlaybackClock newClock() {
            var policy = request.playback();
            return new GesturePlaybackClock(new GestureRequest.Playback(policy.mode(), policy.interruption(), policy.priority(),
                Math.min(policy.maximumDurationMs(), limits.durationMs())), clip.durationMs(),
                clip.blendInMs(), clip.blendOutMs(), now());
        }
        @Override public Status status() { return status; }
        @Override public void close() {
            if (!audience.primaryThread()) { context.mainThread().execute(this::close); return; }
            if (terminal()) return;
            if (suspendedBy != null || queued || projections.isEmpty()) { terminate(); return; }
            closing = true;
            clock.stop(now());
        }
        /** Resumes this paused session under the projections of {@code top}, crossfading from its last pose. */
        private void resumeFrom(Session top) {
            suspendedBy = null;
            if (sameProjectionBinding(top, this)) {
                projections.putAll(top.projections);
                top.projections.clear();
                if (top.pose != null) crossfade = top.pose.clone();
            }
            clock.resume(now());
            crossfadeFrom = clock.elapsedMs();
        }
        void terminate() {
            if (terminal()) return;
            status = Status.COMPLETED;
            sessions.remove(id);
            Session paused = suspended;
            suspended = null;
            if (paused != null && !paused.terminal()) paused.resumeFrom(this);
            Session top = suspendedBy;
            suspendedBy = null;
            if (top != null) {
                // Ending a suspended Gesture ends the Gesture that suspends it (ADR-0111).
                top.suspended = null;
                top.close();
            }
            for (var projection : projections.values()) retire(projection);
            projections.clear();
        }
    }
}
