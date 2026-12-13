package com.apeyron.theatron.module.citizens;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.gesture.NpcRenderTargetProvider;
import com.apeyron.theatron.api.gesture.NpcRenderTargetResult;
import com.apeyron.theatron.api.gesture.RenderTarget;
import java.util.ArrayDeque;
import java.util.EnumMap;
import java.util.EnumSet;
import java.util.Map;
import java.util.Queue;
import java.util.Set;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class CitizensNpcRenderTargetsTest {
    private static final String KEY = "npc:ada";
    private static final UUID NPC_ID = UUID.fromString("00000000-0000-0000-0000-000000000021");
    private static final UUID ENTITY_ONE = UUID.fromString("00000000-0000-0000-0000-000000000022");
    private static final UUID ENTITY_TWO = UUID.fromString("00000000-0000-0000-0000-000000000023");
    private static final UUID WORLD_ID = UUID.fromString("00000000-0000-0000-0000-000000000024");

    @Test
    void dispatchesCaptureThroughMainThreadAndReturnsADetachedSnapshot() {
        QueuedMainThread mainThread = new QueuedMainThread();
        FakeSource source = new FakeSource(available(ENTITY_ONE, 41));
        NpcRenderTargetProvider targets = new CitizensNpcRenderTargets(mainThread, source);

        CompletableFuture<NpcRenderTargetResult> pending = targets.resolve(KEY).toCompletableFuture();

        assertFalse(pending.isDone());
        assertEquals(0, source.reads);
        mainThread.runNext();

        RenderTarget target = pending.join().target().orElseThrow();
        assertEquals(1, source.reads);
        assertEquals(new RenderTarget.Npc(KEY, NPC_ID), target.subject());
        assertEquals(41, target.entityNetworkId());
        assertEquals(ENTITY_ONE, target.entityId());
        assertEquals(WORLD_ID, target.world().id());
        assertEquals("minecraft:overworld", target.world().key());
        assertEquals(new RenderTarget.Transform(1.25, 64, -2.5, 90, 12), target.anchor());
        assertEquals(new RenderTarget.BodyOrientation(80, 90, 12), target.bodyOrientation());
        assertEquals(1.75, target.metadata().scale());
        assertEquals("{\"text\":\"Ada\",\"bold\":true}",
            target.metadata().customName().orElseThrow().json());
        assertEquals(new RenderTarget.BlockPosition(1, 64, -3),
            target.metadata().sleepingPosition().orElseThrow());
        assertEquals(17, target.metadata().displayedScore());
        assertEquals(new RenderTarget.ShoulderEntity("minecraft:parrot", "{Variant:3}"),
            target.metadata().leftShoulder().orElseThrow());
        assertEquals("minecraft:stick", target.equipment().get(
            RenderTarget.EquipmentSlot.MAIN_HAND).typeKey());
        assertTrue(target.metadata().visibleSkinLayers().contains(RenderTarget.SkinLayer.HAT));
    }

    @Test
    void preservesGenerationUntilLifecycleOrEntityIdentityChanges() {
        QueuedMainThread mainThread = new QueuedMainThread();
        FakeSource source = new FakeSource(available(ENTITY_ONE, 41));
        CitizensNpcRenderTargets targets = new CitizensNpcRenderTargets(mainThread, source);

        long first = resolve(targets, mainThread).target().orElseThrow().generation();
        long unchanged = resolve(targets, mainThread).target().orElseThrow().generation();
        assertEquals(first, unchanged);

        source.capture = unavailable(NpcRenderTargetResult.Status.UNSPAWNED);
        targets.invalidate(KEY);
        assertEquals(NpcRenderTargetResult.Status.UNSPAWNED, resolve(targets, mainThread).status());

        source.capture = available(ENTITY_ONE, 41);
        targets.invalidate(KEY);
        long respawned = resolve(targets, mainThread).target().orElseThrow().generation();
        assertTrue(respawned > first);

        source.capture = available(ENTITY_TWO, 52);
        long replaced = resolve(targets, mainThread).target().orElseThrow().generation();
        assertTrue(replaced > respawned);

        source.capture = unavailable(NpcRenderTargetResult.Status.MISSING);
        targets.invalidate(KEY);
        assertEquals(NpcRenderTargetResult.Status.MISSING, resolve(targets, mainThread).status());

        source.capture = available(ENTITY_ONE, 61);
        long recreated = resolve(targets, mainThread).target().orElseThrow().generation();
        assertTrue(recreated > replaced);
    }

    @Test
    void returnsEveryProviderStateAsTypedUnavailability() {
        QueuedMainThread mainThread = new QueuedMainThread();
        FakeSource source = new FakeSource(unavailable(NpcRenderTargetResult.Status.MISSING));
        CitizensNpcRenderTargets targets = new CitizensNpcRenderTargets(mainThread, source);

        assertEquals(NpcRenderTargetResult.Status.INVALID_PLACEMENT_KEY,
            targets.resolve("  ").toCompletableFuture().join().status());
        for (NpcRenderTargetResult.Status status : Set.of(
            NpcRenderTargetResult.Status.MISSING,
            NpcRenderTargetResult.Status.UNSPAWNED,
            NpcRenderTargetResult.Status.NON_PLAYER,
            NpcRenderTargetResult.Status.STALE)) {
            source.capture = unavailable(status);
            assertEquals(status, resolve(targets, mainThread).status());
        }

        CompletableFuture<NpcRenderTargetResult> queued = targets.resolve(KEY).toCompletableFuture();
        targets.close();
        assertTrue(queued.isDone());
        assertEquals(NpcRenderTargetResult.Status.PROVIDER_UNAVAILABLE, queued.join().status());
        mainThread.runNext();
        assertEquals(NpcRenderTargetResult.Status.PROVIDER_UNAVAILABLE,
            targets.resolve(KEY).toCompletableFuture().join().status());
    }

    private static NpcRenderTargetResult resolve(
        NpcRenderTargetProvider provider, QueuedMainThread mainThread
    ) {
        CompletableFuture<NpcRenderTargetResult> result = provider.resolve(KEY).toCompletableFuture();
        mainThread.runNext();
        return result.join();
    }

    private static CitizensRenderTargetSource.Capture available(UUID entityId, int networkId) {
        EnumMap<RenderTarget.EquipmentSlot, RenderTarget.EquipmentItem> equipment =
            new EnumMap<>(RenderTarget.EquipmentSlot.class);
        for (RenderTarget.EquipmentSlot slot : RenderTarget.EquipmentSlot.values()) {
            if (slot != RenderTarget.EquipmentSlot.NONE) {
                equipment.put(slot, RenderTarget.EquipmentItem.empty());
            }
        }
        equipment.put(RenderTarget.EquipmentSlot.MAIN_HAND,
            new RenderTarget.EquipmentItem("minecraft:stick", 1, "c3RpY2s="));
        RenderTarget.VisibleMetadata metadata = new RenderTarget.VisibleMetadata(
            false, false, false, false, false, false, false, false,
            300, 1.75, Optional.of(new RenderTarget.ComponentSnapshot(
                "{\"text\":\"Ada\",\"bold\":true}")),
            true, false, true, "SLEEPING",
            Optional.of(new RenderTarget.BlockPosition(1, 64, -3)), 0,
            false, RenderTarget.EquipmentSlot.NONE, 20, 0, 17, 0, 0,
            RenderTarget.MainHand.RIGHT,
            Optional.of(new RenderTarget.ShoulderEntity("minecraft:parrot", "{Variant:3}")),
            Optional.empty(), Set.of(), EnumSet.of(RenderTarget.SkinLayer.HAT));
        return CitizensRenderTargetSource.Capture.available(new CitizensRenderTargetSource.TargetState(
            NPC_ID, networkId, entityId,
            new RenderTarget.WorldIdentity(WORLD_ID, "minecraft:overworld"),
            new RenderTarget.Transform(1.25, 64, -2.5, 90, 12),
            new RenderTarget.BodyOrientation(80, 90, 12), metadata, equipment));
    }

    private static CitizensRenderTargetSource.Capture unavailable(NpcRenderTargetResult.Status status) {
        return CitizensRenderTargetSource.Capture.unavailable(status, "unavailable");
    }

    private static final class FakeSource implements CitizensRenderTargetSource {
        private Capture capture;
        private int reads;

        private FakeSource(Capture capture) {
            this.capture = capture;
        }

        @Override
        public Capture capture(String placementKey) {
            reads++;
            return capture;
        }
    }

    private static final class QueuedMainThread implements MainThread {
        private final Queue<Runnable> tasks = new ArrayDeque<>();

        @Override public void execute(Runnable task) { tasks.add(task); }
        @Override public Registration later(long delayTicks, Runnable task) {
            throw new UnsupportedOperationException();
        }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            throw new UnsupportedOperationException();
        }

        private void runNext() {
            tasks.remove().run();
        }
    }
}
