package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.gesture.*;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.google.gson.JsonParser;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicLong;
import java.util.logging.Logger;
import org.bukkit.configuration.ConfigurationSection;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

final class CompiledGestureRuntimeTest {
    private static final String FLOSS = "theatron:floss", BACKFLIP = "theatron:backflip", TAKE_L = "theatron:take_l";

    @Test void privateAudienceRequiresTrackingAndCurrentPackAndParksWithoutViewers() throws Exception {
        var f = new Fixture();
        var handle = f.runtime.request(f.request(GestureRequest.Interruption.REPLACE, 0)).handle();
        f.step(50); assertEquals(0, f.runtime.metrics().evaluations()); assertTrue(f.transport.active.isEmpty());
        f.runtime.packStatus(UUID.randomUUID(), f.alice, true);
        f.step(50); assertTrue(f.transport.active.isEmpty());
        f.runtime.packStatus(f.assets.packId(), f.alice, true);
        f.runtime.packStatus(f.assets.packId(), f.bob, true);
        f.step(50); assertEquals(Set.of(f.alice), f.transport.viewers());
        f.audience.trackers.clear(); f.step(50);
        assertTrue(f.transport.active.isEmpty()); long evaluations = f.runtime.metrics().evaluations();
        f.step(10_000); assertEquals(evaluations, f.runtime.metrics().evaluations());
        f.audience.trackers.add(f.alice); f.step(50); assertEquals(Set.of(f.alice), f.transport.viewers());
        handle.close(); handle.close(); f.step(250);
        assertTrue(handle.terminal()); assertEquals(0, f.runtime.metrics().npcSessions()); assertTrue(f.transport.active.isEmpty());
    }

    @Test void boundsQueueRejectsLowerPriorityAndCrossfadesWithoutAnotherMask() throws Exception {
        var f = new Fixture(); f.ready();
        var first = f.runtime.request(f.request(GestureRequest.Interruption.REPLACE, 10));
        f.step(100);
        assertEquals(GestureOutcome.Status.REFUSED_LOWER_PRIORITY,
            f.runtime.request(f.request(GestureRequest.Interruption.IGNORE_LOWER_PRIORITY, 9)).status());
        var replacement = f.runtime.request(f.request(GestureRequest.Interruption.REPLACE, 20));
        f.step(100); assertTrue(first.handle().terminal()); assertEquals(1, f.transport.spawns);
        var queued = new ArrayList<GestureHandle>();
        for (int i = 0; i < 4; i++) {
            var outcome = f.runtime.request(f.request(GestureRequest.Interruption.QUEUE, 0));
            assertEquals(GestureOutcome.Status.QUEUED, outcome.status()); queued.add(outcome.handle());
        }
        assertEquals(GestureOutcome.Status.REFUSED_CAPACITY, f.runtime.request(f.request(GestureRequest.Interruption.QUEUE, 0)).status());
        queued.getLast().close(); assertTrue(queued.getLast().terminal());
        replacement.handle().close(); f.step(250); f.step(50);
        assertEquals(2, f.transport.spawns);
        f.runtime.close(); assertTrue(f.transport.active.isEmpty());
        queued.forEach(handle -> assertTrue(handle.terminal()));
    }

    @Test void sharesEvaluationAndRetriesCleanupThenSurvivesOneThousandCycles() throws Exception {
        var f = new Fixture(); f.ready();
        f.runtime.packStatus(f.assets.packId(), f.bob, true);
        var tracking = f.runtime.request(new GestureRequest(GestureIds.TALK, f.target, ViewPolicy.TRACKING, Set.of()));
        f.step(50); assertEquals(1, f.runtime.metrics().evaluations()); assertEquals(2, f.transport.active.size());
        f.transport.failCleanup = true; f.runtime.clearSessions();
        assertEquals(1, f.runtime.metrics().retiring()); f.step(50);
        assertEquals(0, f.runtime.metrics().retiring()); assertTrue(tracking.handle().terminal());
        for (int i = 0; i < 1000; i++) {
            var handle = f.runtime.request(f.request(GestureRequest.Interruption.REPLACE, 0)).handle();
            f.step(50); handle.close(); handle.close(); f.step(250);
        }
        assertEquals(0, f.runtime.metrics().npcSessions()); assertEquals(0, f.runtime.metrics().npcProjections());
        assertTrue(f.transport.active.isEmpty());
    }

    @Test void replacementAfterRespawnCannotInheritAnOldProjection() throws Exception {
        var f = new Fixture(); f.ready();
        var oldHandle = f.runtime.request(f.request(GestureRequest.Interruption.REPLACE, 0)).handle();
        f.step(50);
        var old = f.target;
        f.target = new RenderTarget(old.subject(), old.entityNetworkId() + 1, UUID.randomUUID(), old.world(),
            old.anchor(), old.bodyOrientation(), old.metadata(), old.equipment(), old.generation() + 1, old.skin());
        f.runtime.request(f.request(GestureRequest.Interruption.REPLACE, 0));
        f.step(50);
        assertTrue(oldHandle.terminal()); assertEquals(2, f.transport.spawns);
        assertTrue(f.transport.active.stream().allMatch(key -> key.subjectGeneration() == f.target.generation()));
    }

    @Test void compensatesPublicationWithoutLosingOldHandlesAndAcceptsLocalDeactivation() throws Exception {
        var f = new Fixture(); f.ready();
        var handle = f.runtime.request(f.request(GestureRequest.Interruption.REPLACE, 0)).handle();
        f.step(50);
        var materializer = new GestureRuntimeMaterializer(f.main, f.runtime, manifest -> { throw new AssertionError("Empty deactivation downloaded a pack"); }, "paper-1.21.4");
        var local = com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local();
        var transition = materializer.prepare(local, List.of());
        transition.apply(); transition.publish(); f.step(1000);
        assertFalse(handle.terminal()); assertEquals(1, f.transport.active.size());
        transition.compensate(local, List.of()); transition.afterPublish(); f.step(50);
        assertSame(f.assets, f.runtime.assets()); assertFalse(handle.terminal());
        var deactivate = materializer.prepare(local, List.of());
        deactivate.apply(); deactivate.publish(); deactivate.afterPublish();
        assertTrue(handle.terminal()); assertNull(f.runtime.assets()); assertTrue(f.transport.active.isEmpty());
    }

    @Test void nullParticipantInputReturnsTypedOutcomeInsteadOfThrowing() throws Exception {
        var f = new Fixture();
        assertDoesNotThrow(() -> f.runtime.request(new GestureRequest(GestureIds.TALK, f.target, ViewPolicy.TRACKING, null)));
        assertEquals(GestureOutcome.Status.REFUSED_RENDERER_UNAVAILABLE,
            f.runtime.request(new GestureRequest(GestureIds.TALK, f.target, ViewPolicy.PRIVATE, null)).status());
    }

    @Test void playsEveryClipOfTheActiveSetWithItsOwnDurationAndRefusesAnUnknownId() throws Exception {
        var f = new Fixture(); f.ready();
        for (var clip : Map.of(FLOSS, 2550L, TAKE_L, 3417L, BACKFLIP, 2400L, "theatron:dab", 2000L,
                "theatron:no", 1500L, "theatron:wave", 7000L, "theatron:yes", 2000L).entrySet()) {
            var outcome = f.runtime.request(f.request(clip.getKey(), GestureRequest.Mode.ONCE, GestureRequest.Interruption.REPLACE, 60_000));
            assertEquals(GestureOutcome.Status.STARTED, outcome.status());
            f.step(clip.getValue() + 150);
            assertFalse(outcome.handle().terminal(), clip.getKey() + " still blends out");
            f.step(50);
            assertTrue(outcome.handle().terminal(), clip.getKey() + " ends after its own duration and blend");
        }
        var unknown = f.runtime.request(f.request("theatron:cartwheel", GestureRequest.Mode.ONCE, GestureRequest.Interruption.REPLACE, 60_000));
        assertEquals(GestureOutcome.Status.REFUSED_UNKNOWN_GESTURE, unknown.status());
        assertTrue(unknown.handle().terminal());
        assertEquals(Map.of(CompiledGestureRuntime.Refusal.UNKNOWN_GESTURE, 1L), f.runtime.refusals());
    }

    @Test void suspendPausesTheActiveGestureAndResumesItWithACrossfadeExcludingThePause() throws Exception {
        var f = new Fixture(); f.ready();
        var talk = f.runtime.request(f.request(GestureRequest.Interruption.REPLACE, 0)).handle();
        f.step(50); f.step(50);
        var floss = f.runtime.request(f.request(FLOSS, GestureRequest.Mode.ONCE, GestureRequest.Interruption.SUSPEND, 60_000));
        assertEquals(GestureOutcome.Status.STARTED, floss.status());
        assertFalse(talk.terminal()); assertEquals(1, f.runtime.metrics().suspended());
        while (!floss.handle().terminal()) {
            f.step(50);
            assertFalse(talk.terminal(), "the paused Gesture keeps an active handle");
            assertEquals(Set.of(f.alice), f.transport.viewers());
        }
        assertEquals(2850, f.time.get(), "floss ran its own 2550 ms plus blend-out");
        assertEquals(0, f.runtime.metrics().suspended()); assertEquals(1, f.runtime.metrics().npcSessions());
        var talkClip = f.assets.clips().get(GestureIds.TALK);
        f.step(50);
        assertFalse(Arrays.equals(talkClip.evaluator().sample(150, CompiledGesture.Mode.LOOP, 1, 0, 0), f.transport.lastPose),
            "resuming crossfades from the suspending Gesture's last pose");
        f.step(200);
        // Talk played 100 ms before the pause and 250 ms after it; the 2750 ms pause is not playback time.
        assertArrayEquals(talkClip.evaluator().sample(350, CompiledGesture.Mode.LOOP, 1, 0, 0), f.transport.lastPose, 1e-9);
        assertEquals(1, f.transport.spawns, "the resumed Gesture keeps the same projections");
        assertFalse(talk.terminal());
    }

    @Test void suspendOverASuspendingGestureReplacesItAndClosingTheSuspendedGestureClosesBoth() throws Exception {
        var f = new Fixture(); f.ready();
        var talk = f.runtime.request(f.request(GestureRequest.Interruption.REPLACE, 0)).handle();
        f.step(50);
        var floss = f.runtime.request(f.request(FLOSS, GestureRequest.Mode.LOOP, GestureRequest.Interruption.SUSPEND, 30_000)).handle();
        f.step(50);
        var backflip = f.runtime.request(f.request(BACKFLIP, GestureRequest.Mode.LOOP, GestureRequest.Interruption.SUSPEND, 30_000)).handle();
        assertTrue(floss.terminal(), "the top of the stack is replaced, not stacked");
        assertFalse(talk.terminal()); assertFalse(backflip.terminal());
        assertEquals(2, f.runtime.metrics().npcSessions()); assertEquals(1, f.runtime.metrics().suspended());
        f.step(50); assertEquals(1, f.transport.spawns);
        talk.close();
        assertTrue(talk.terminal());
        f.step(250);
        assertTrue(backflip.terminal(), "closing the suspended Gesture closes the Gesture suspending it");
        assertEquals(0, f.runtime.metrics().npcSessions()); assertTrue(f.transport.active.isEmpty());
    }

    @Test void nearbyOverAnotherPlayersPrivateGestureIsRefusedAndRefusalsAreCountedPerReason() throws Exception {
        var f = new Fixture(); f.ready();
        var talk = f.runtime.request(f.request(GestureRequest.Interruption.REPLACE, 0)).handle();
        var nearby = f.runtime.request(new GestureRequest(FLOSS, f.target, ViewPolicy.TRACKING, Set.of(),
            new GestureRequest.Playback(GestureRequest.Mode.ONCE, GestureRequest.Interruption.SUSPEND, 0, 60_000)));
        assertEquals(GestureOutcome.Status.REFUSED_RENDERER_UNAVAILABLE, nearby.status());
        assertFalse(talk.terminal()); assertEquals(0, f.runtime.metrics().suspended());
        var old = f.target;
        var uncaptured = new RenderTarget(old.subject(), old.entityNetworkId(), old.entityId(), old.world(),
            old.anchor(), old.bodyOrientation(), old.metadata(), old.equipment(), old.generation(), Optional.empty());
        f.runtime.request(new GestureRequest(FLOSS, uncaptured, ViewPolicy.PRIVATE, Set.of(f.bob)));
        f.runtime.request(new GestureRequest(FLOSS, f.target, ViewPolicy.TRACKING, Set.of()));
        f.runtime.request(new GestureRequest("theatron:cartwheel", f.target, ViewPolicy.PRIVATE, Set.of(f.alice)));
        assertEquals(Map.of(CompiledGestureRuntime.Refusal.AUDIENCE_CONFLICT, 2L, CompiledGestureRuntime.Refusal.SKIN_UNAVAILABLE, 1L,
            CompiledGestureRuntime.Refusal.UNKNOWN_GESTURE, 1L), f.runtime.refusals());
    }

    @Test void flowGesturesMapAudienceAndPlaybackAndNeverFailTheCaller() throws Exception {
        var f = new Fixture(); f.ready();
        f.runtime.packStatus(f.assets.packId(), f.bob, true);
        var effects = new GestureEffects(f.context, f.runtime);
        effects.play(new GestureEffectsContract.Request(f.alice, f.npc(), FLOSS, GestureEffectsContract.Audience.NEARBY, GestureEffectsContract.Playback.once()));
        f.step(50);
        assertEquals(Set.of(f.alice, f.bob), f.transport.viewers(), "nearby renders for every current tracker");
        f.step(2650); assertEquals(1, f.runtime.metrics().npcSessions());
        f.step(50); assertEquals(0, f.runtime.metrics().npcSessions(), "once plays the clip a single time");
        effects.play(new GestureEffectsContract.Request(f.alice, f.npc(), TAKE_L, GestureEffectsContract.Audience.PRIVATE, GestureEffectsContract.Playback.loop(8)));
        f.step(50);
        assertEquals(Set.of(f.alice), f.transport.viewers(), "private renders only for the Triggering Player");
        f.step(8100); assertEquals(1, f.runtime.metrics().npcSessions(), "the loop outlives several clip cycles");
        f.step(50); assertEquals(0, f.runtime.metrics().npcSessions(), "the loop is bounded by its authored seconds");
        assertDoesNotThrow(() -> effects.play(new GestureEffectsContract.Request(f.alice, f.npc(), "theatron:cartwheel",
            GestureEffectsContract.Audience.PRIVATE, GestureEffectsContract.Playback.once())));
        assertDoesNotThrow(() -> effects.play(new GestureEffectsContract.Request(f.alice, new RuntimeResourceReference("theatron:npc", "scene:missing"),
            FLOSS, GestureEffectsContract.Audience.PRIVATE, GestureEffectsContract.Playback.once())));
        assertEquals(Map.of(CompiledGestureRuntime.Refusal.UNKNOWN_GESTURE, 1L, CompiledGestureRuntime.Refusal.TARGET_UNAVAILABLE, 1L),
            f.runtime.refusals());
        assertEquals(0, f.runtime.metrics().npcSessions());
    }

    @Test void conversationTalkIsSuspendedByAFlowGestureResumesAndEndsItsGestureWhenTheConversationEnds() throws Exception {
        var f = new Fixture(); f.ready();
        var effects = new GestureEffects(f.context, f.runtime);
        // Exactly what ConversationTalkBridge requests for the participant.
        var talk = f.runtime.request(new GestureRequest(GestureIds.TALK, f.target, ViewPolicy.PRIVATE, Set.of(f.alice))).handle();
        f.step(50);
        effects.play(new GestureEffectsContract.Request(f.alice, f.npc(), BACKFLIP, GestureEffectsContract.Audience.PRIVATE, GestureEffectsContract.Playback.once()));
        assertEquals(1, f.runtime.metrics().suspended());
        f.step(2600);
        assertFalse(talk.terminal()); assertEquals(0, f.runtime.metrics().suspended()); assertEquals(1, f.runtime.metrics().npcSessions());
        effects.play(new GestureEffectsContract.Request(f.alice, f.npc(), FLOSS, GestureEffectsContract.Audience.PRIVATE, GestureEffectsContract.Playback.loop(30)));
        f.step(50); assertEquals(1, f.runtime.metrics().suspended());
        talk.close();
        f.step(250);
        assertTrue(talk.terminal()); assertEquals(0, f.runtime.metrics().npcSessions()); assertTrue(f.transport.active.isEmpty());
        assertEquals(1, f.transport.spawns, "Talk and both Gestures shared one projection per viewer");
    }

    @Test void aPerformerSeesTheirOwnPlayerGestureWhichOutlivesTheNpcRenderTargets() throws Exception {
        var f = new Fixture(); f.ready();
        UUID carol = UUID.randomUUID();
        var performer = f.player(carol);
        f.runtime.packStatus(f.assets.packId(), carol, true);
        var npc = f.runtime.request(new GestureRequest(FLOSS, f.target, ViewPolicy.PRIVATE, Set.of(f.alice))).handle();
        var own = f.runtime.request(new GestureRequest(BACKFLIP, performer, ViewPolicy.TRACKING, Set.of(), once())).handle();
        f.step(50);
        assertEquals(Set.of(f.alice, carol), f.transport.viewersOf(performer.subject().id()),
            "the performer watches their own avatar beside every tracker with the pack");
        f.runtime.clearNpcSessions();
        assertTrue(npc.terminal()); assertFalse(own.terminal(), "Player Gestures never depended on the NPC render targets");
        f.players.remove(carol); f.step(50);
        assertTrue(own.terminal(), "a performer who is no longer capturable ends the Gesture");
    }

    @Test void dressesEachSkinOnceAndEndsAGestureWhoseSkinCannotBeRead() throws Exception {
        var f = new Fixture(); f.ready();
        var first = f.runtime.request(f.request(GestureRequest.Interruption.REPLACE, 0)).handle();
        f.step(50); assertEquals(1, f.transport.spawns);
        first.close(); f.step(250); assertTrue(first.terminal());
        f.runtime.request(f.request(GestureRequest.Interruption.REPLACE, 0)); f.step(50);
        assertEquals(2, f.transport.spawns); assertEquals(Map.of(f.skin.textureId(), 1), f.reads, "a decoded skin is reused");
        UUID dave = UUID.randomUUID();
        var unreadable = f.player(dave, new RenderTarget.SkinTexture("dead", "classic"));
        f.runtime.packStatus(f.assets.packId(), dave, true);
        var refused = f.runtime.request(new GestureRequest(FLOSS, unreadable, ViewPolicy.TRACKING, Set.of(), once())).handle();
        f.step(50);
        assertTrue(refused.terminal()); assertEquals(2, f.transport.spawns, "nothing renders without the skin");
        assertEquals(Map.of(CompiledGestureRuntime.Refusal.SKIN_UNAVAILABLE, 1L), f.runtime.refusals());
    }

    private static GestureRequest.Playback once() {
        return new GestureRequest.Playback(GestureRequest.Mode.ONCE, GestureRequest.Interruption.REPLACE, 0, 60_000);
    }

    static final class Fixture {
        final UUID alice = UUID.randomUUID(), bob = UUID.randomUUID();
        final RenderTarget.SkinTexture skin = new RenderTarget.SkinTexture("abc123", "classic");
        final Map<UUID, RenderTarget> players = new HashMap<>();
        final PlayerTargets targets = id -> Optional.ofNullable(players.get(id));
        final Map<String, Integer> reads = new HashMap<>();
        final AtomicLong time = new AtomicLong();
        final Audience audience = new Audience();
        final Transport transport = new Transport();
        RenderTarget target;
        final GestureAssets assets;
        final CompiledGestureRuntime runtime;
        final MainThread main;
        final ModuleContext context;
        Fixture() throws Exception { this((ConfigurationSection) null); }
        /** A runtime reading {@code config} as the module's optional local config. */
        Fixture(ConfigurationSection config) throws Exception {
            var old = GestureModuleLifecycleTest.validSpikeRequest().target();
            target = new RenderTarget(old.subject(), old.entityNetworkId(), old.entityId(), old.world(),
                old.anchor(), old.bodyOrientation(), old.metadata(), old.equipment(), old.generation(), Optional.of(skin));
            Path root = Path.of(System.getProperty("theatron.gesture.fixtureRoot"));
            var clips = CompiledGesture.decode(JsonParser.parseString(Files.readString(root.resolve("rig.json"))).getAsJsonObject(),
                JsonParser.parseString(Files.readString(root.resolve("clips.json"))).getAsJsonObject());
            assets = new GestureAssets("deployment", "b".repeat(64), UUID.randomUUID(), clips, SkinIndexTest.synthetic(), true);
            var capabilities = new GestureModuleLifecycleTest.TestCapabilities();
            capabilities.provide(NpcRenderTargetProvider.CAPABILITY, key -> CompletableFuture.completedFuture(key.equals(placementKey())
                ? NpcRenderTargetResult.available(target) : NpcRenderTargetResult.unavailable(NpcRenderTargetResult.Status.MISSING, "missing")));
            main = new MainThread() {
                @Override public void execute(Runnable task) { task.run(); }
                @Override public Registration later(long delay, Runnable task) { return () -> {}; }
                @Override public Registration repeating(long delay, long period, Runnable task) { return () -> {}; }
            };
            context = (ModuleContext) Proxy.newProxyInstance(getClass().getClassLoader(), new Class<?>[]{ModuleContext.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "capabilities" -> capabilities;
                    case "config" -> config;
                    case "mainThread" -> main;
                    case "logger" -> Logger.getAnonymousLogger();
                    default -> null;
                });
            audience.trackers.addAll(Set.of(alice, bob));
            byte[] png = GestureSkinsTest.png(0xFF336699);
            var skins = new GestureSkins(id -> {
                reads.merge(id, 1, Integer::sum);
                if (id.equals("dead")) throw new java.io.IOException("unreadable");
                return png;
            }, Runnable::run);
            runtime = new CompiledGestureRuntime(context, transport, audience, time::get, (viewer, npc, marker, key) -> {},
                skins, targets);
            runtime.publish(assets);
        }
        RenderTarget player(UUID id) { return player(id, skin); }
        /** A capturable player wearing {@code texture}; removing it from {@link #players} makes it uncapturable. */
        RenderTarget player(UUID id, RenderTarget.SkinTexture texture) {
            var performer = new RenderTarget(new RenderTarget.Player(id), 300 + players.size(), id, target.world(), target.anchor(),
                target.bodyOrientation(), target.metadata(), target.equipment(), 1, Optional.of(texture));
            players.put(id, performer);
            return performer;
        }
        String placementKey() { return ((RenderTarget.Npc) target.subject()).placementKey(); }
        void step(long ms) { time.addAndGet(ms); runtime.tick(); }
        void ready() { runtime.packStatus(assets.packId(), alice, true); }
        RuntimeResourceReference npc() { return new RuntimeResourceReference("theatron:npc", placementKey()); }
        GestureRequest request(GestureRequest.Interruption policy, int priority) {
            return new GestureRequest(GestureIds.TALK, target, ViewPolicy.PRIVATE, Set.of(alice),
                new GestureRequest.Playback(GestureRequest.Mode.LOOP, policy, priority, 600_000));
        }
        GestureRequest request(String clip, GestureRequest.Mode mode, GestureRequest.Interruption policy, int maximumMs) {
            return new GestureRequest(clip, target, ViewPolicy.PRIVATE, Set.of(alice), new GestureRequest.Playback(mode, policy, 0, maximumMs));
        }
    }
    static final class Audience implements GestureAudience {
        final Set<UUID> trackers = new HashSet<>();
        /** Each entity's live world, as Bukkit reports it; an entity absent here is where its snapshot says. */
        final Map<UUID, RenderTarget.WorldIdentity> worlds = new HashMap<>();
        @Override public boolean primaryThread() { return true; }
        @Override public boolean current(RenderTarget target) {
            return worlds.getOrDefault(target.entityId(), target.world()).equals(target.world());
        }
        @Override public Set<UUID> trackers(RenderTarget target) { return Set.copyOf(trackers); }
        @Override public boolean connected(UUID viewer) { return true; }
    }
    static final class Transport implements GestureRenderTransport {
        final Set<ProjectionKey> active = new HashSet<>();
        int spawns;
        boolean failCleanup;
        double[] lastPose;
        @Override public void disconnect(UUID viewer) { }
        Set<UUID> viewers() { Set<UUID> result = new HashSet<>(); for (var key : active) result.add(key.viewerId()); return result; }
        Set<UUID> viewersOf(UUID subject) {
            Set<UUID> result = new HashSet<>();
            for (var key : active) if (key.subjectId().equals(subject)) result.add(key.viewerId());
            return result;
        }
        @Override public CompiledProjection allocate(ProjectionKey key, RenderTarget target) {
            return new CompiledProjection(key, new int[11]);
        }
        @Override public void spawn(CompiledProjection projection, RenderTarget target, List<SkinIndex.Dressed> skin, double[] pose) {
            assertEquals(CompiledGesture.BONES.size() - 1, skin.size());
            spawns++; assertTrue(active.add(projection.key)); lastPose = pose.clone();
        }
        @Override public void pose(CompiledProjection projection, RenderTarget target, double[] pose) {
            assertTrue(active.contains(projection.key)); lastPose = pose.clone();
        }
        @Override public void destroy(CompiledProjection projection, boolean connected) {
            if (failCleanup) { failCleanup = false; throw new IllegalStateException("injected cleanup failure"); }
            active.remove(projection.key);
        }
    }
}
