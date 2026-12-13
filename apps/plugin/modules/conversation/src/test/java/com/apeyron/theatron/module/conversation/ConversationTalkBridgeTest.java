package com.apeyron.theatron.module.conversation;

import com.apeyron.theatron.api.gesture.*;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

final class ConversationTalkBridgeTest {
    @Test void onePrivateHandleSpansMessagesAndEveryTerminalPathClosesIt() {
        var requests = new ArrayList<GestureRequest>();
        var closes = new AtomicInteger();
        GestureProvider provider = request -> {
            requests.add(request);
            return new GestureOutcome(GestureOutcome.Status.STARTED, new GestureHandle() {
                boolean closed;
                @Override public Status status() { return closed ? Status.COMPLETED : Status.ACTIVE; }
                @Override public void close() { if (!closed) { closed = true; closes.incrementAndGet(); } }
            }, "");
        };
        var bridge = new ConversationTalkBridge(() -> provider,
            () -> key -> CompletableFuture.completedFuture(NpcRenderTargetResult.available(target())), Runnable::run);
        var runtime = new ConversationRuntime();
        var surface = new ConversationRuntimeTest.RecordingSurface();
        runtime.bindUi(surface); runtime.bindTalk(bridge);
        var definition = new ConversationDefinition("talk", "talk", "Ada", "first", Map.of(
            "first", new ConversationDefinition.Node("first", "message", "Hello"),
            "last", new ConversationDefinition.Node("last", "message", "Goodbye")), Map.of("first", List.of("last")));
        runtime.replaceAll(List.of(definition));
        var player = ConversationRuntimeTest.player(UUID.randomUUID());
        var anchor = ConversationRuntimeTest.anchor("scene:npc");
        for (int i = 0; i < 1000; i++) {
            assertTrue(runtime.open(player, "talk", "Ada", anchor));
            assertTrue(runtime.choose(player, ConversationRuntime.CONTINUE_TOKEN));
            assertEquals(i + 1, requests.size());
            assertTrue(runtime.choose(player, ConversationRuntime.CONTINUE_TOKEN));
            runtime.clear(player);
            assertEquals(i + 1, closes.get());
        }
        for (var request : requests) {
            assertEquals(GestureIds.TALK, request.gestureId()); assertEquals(ViewPolicy.PRIVATE, request.viewPolicy());
            assertEquals(Set.of(player.getUniqueId()), request.participants());
        }
        runtime.open(player, "talk", "Ada", anchor); runtime.clearByAnchor("scene:npc");
        runtime.open(player, "talk", "Ada", anchor); runtime.replaceAll(List.of(definition));
        runtime.open(player, "talk", "Ada", anchor); runtime.clearAll();
        runtime.open(player, "talk", "Ada", anchor); runtime.unbindUi(surface);
        assertEquals(requests.size(), closes.get());
    }

    @Test void aSuspendingGestureLeavesTalkToTheRuntimeAndEndingTheConversationClosesTalk() {
        var requests = new ArrayList<GestureRequest>();
        var open = new ArrayList<GestureHandle>();
        GestureProvider provider = request -> {
            requests.add(request);
            var handle = new GestureHandle() {
                boolean closed;
                @Override public Status status() { return closed ? Status.COMPLETED : Status.ACTIVE; }
                @Override public void close() { closed = true; }
            };
            open.add(handle);
            return new GestureOutcome(GestureOutcome.Status.STARTED, handle, "");
        };
        var bridge = new ConversationTalkBridge(() -> provider,
            () -> key -> CompletableFuture.completedFuture(NpcRenderTargetResult.available(target())), Runnable::run);
        var runtime = new ConversationRuntime();
        runtime.bindUi(new ConversationRuntimeTest.RecordingSurface()); runtime.bindTalk(bridge);
        var definition = new ConversationDefinition("talk", "talk", "Ada", "first", Map.of(
            "first", new ConversationDefinition.Node("first", "message", "Hello"),
            "last", new ConversationDefinition.Node("last", "message", "Goodbye")), Map.of("first", List.of("last")));
        runtime.replaceAll(List.of(definition));
        var player = ConversationRuntimeTest.player(UUID.randomUUID());
        assertTrue(runtime.open(player, "talk", "Ada", ConversationRuntimeTest.anchor("scene:npc")));
        var talk = requests.getFirst();
        // The Talk request the Gesture runtime can suspend: private to the participant, replace-on-arrival.
        assertEquals(GestureIds.TALK, talk.gestureId()); assertEquals(ViewPolicy.PRIVATE, talk.viewPolicy());
        assertEquals(Set.of(player.getUniqueId()), talk.participants()); assertEquals(GestureRequest.Playback.talk(), talk.playback());
        // A Conversation Gesture reaches the runtime on its own, with SUSPEND, while Talk's handle stays open.
        var gesture = provider.request(new GestureRequest("theatron:backflip", talk.target(), ViewPolicy.PRIVATE, Set.of(player.getUniqueId()),
            new GestureRequest.Playback(GestureRequest.Mode.ONCE, GestureRequest.Interruption.SUSPEND, 0, 60_000)));
        gesture.handle().close();
        assertTrue(runtime.choose(player, ConversationRuntime.CONTINUE_TOKEN));
        assertEquals(2, requests.size(), "the Conversation never re-requests Talk after a Gesture");
        assertFalse(open.getFirst().terminal());
        runtime.clear(player);
        assertTrue(open.getFirst().terminal(), "ending the Conversation closes its Talk, which ends a Gesture suspending it");
    }

    @Test void asynchronousResolutionCannotReviveClosedSessionAndFailuresRemainOptional() {
        var resolution = new CompletableFuture<NpcRenderTargetResult>();
        var requests = new AtomicInteger();
        GestureProvider provider = request -> { requests.incrementAndGet(); throw new IllegalStateException("provider lost"); };
        NpcRenderTargetProvider resolver = key -> resolution;
        var bridge = new ConversationTalkBridge(() -> provider, () -> resolver, Runnable::run);
        bridge.open("old", UUID.randomUUID(), "scene:npc"); bridge.close("old");
        resolution.complete(NpcRenderTargetResult.available(target()));
        assertEquals(0, requests.get());
        assertDoesNotThrow(() -> bridge.open("new", UUID.randomUUID(), "scene:npc"));
        assertEquals(1, requests.get());
        assertDoesNotThrow(bridge::clear);
        assertDoesNotThrow(() -> new ConversationTalkBridge(() -> null, () -> null, Runnable::run).open("missing", UUID.randomUUID(), "scene:npc"));
    }

    private static RenderTarget target() {
        var equipment = new EnumMap<RenderTarget.EquipmentSlot, RenderTarget.EquipmentItem>(RenderTarget.EquipmentSlot.class);
        for (var slot : RenderTarget.EquipmentSlot.values()) if (slot != RenderTarget.EquipmentSlot.NONE) equipment.put(slot, RenderTarget.EquipmentItem.empty());
        var metadata = new RenderTarget.VisibleMetadata(false, false, false, false, false, false, false, false,
            300, 1, Optional.empty(), false, false, true, "STANDING", Optional.empty(), 0, false,
            RenderTarget.EquipmentSlot.NONE, 20, 0, 0, 0, 0, RenderTarget.MainHand.RIGHT,
            Optional.empty(), Optional.empty(), Set.of(), Set.of());
        return new RenderTarget(new RenderTarget.Npc("scene:npc", UUID.randomUUID()), 100, UUID.randomUUID(),
            new RenderTarget.WorldIdentity(UUID.randomUUID(), "minecraft:overworld"),
            new RenderTarget.Transform(0, 64, 0, 0, 0), new RenderTarget.BodyOrientation(0, 0, 0), metadata, equipment, 1);
    }
}
