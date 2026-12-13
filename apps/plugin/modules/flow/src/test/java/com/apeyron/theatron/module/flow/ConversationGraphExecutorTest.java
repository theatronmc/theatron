package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.conversation.ConversationActionExecutor;
import com.apeyron.theatron.api.flow.FlowInvocationContract;
import com.apeyron.theatron.extensions.sdk.host.InvocationJournal;
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue;
import com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence;
import org.bukkit.entity.Player;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.atomic.AtomicInteger;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ConversationGraphExecutorTest {
    @TempDir File directory;
    private final MainThread main = new MainThread() {
        public void execute(Runnable task) { task.run(); }
        public Registration later(long ticks, Runnable task) { throw new AssertionError(); }
        public Registration repeating(long delay, long period, Runnable task) { throw new AssertionError(); }
    };
    private ConversationActionExecutor.Action action(ConversationActionExecutor.RewardMode mode) {
        return new ConversationActionExecutor.Action("module:conversation/" + "a".repeat(64) + "/" + "c".repeat(64), "called" + "b".repeat(24), mode,
            mode == ConversationActionExecutor.RewardMode.COOLDOWN_PER_PLAYER ? 60 : 0);
    }
    private Player player() { Player player = mock(Player.class); when(player.getUniqueId()).thenReturn(UUID.randomUUID()); return player; }
    private ConversationGraphExecutor executor(FlowInvocationContract host) {
        return new ConversationGraphExecutor(() -> host, new FlowStateStore(directory), main, Runnable::run);
    }
    @Test void waitsForThePublishedProgramAndPreservesPlayerAndRoot() {
        Player player = player(); var pending = new CompletableFuture<FlowInvocationContract.Result>();
        var action = action(ConversationActionExecutor.RewardMode.ALWAYS);
        var executor = executor((key, root, occurrence, journal) -> {
            assertEquals(action.graphKey(), key); assertEquals(action.root(), root);
            assertEquals(player.getUniqueId(), occurrence.getPlayerId()); return pending;
        });
        var result = executor.execute(player, "dialogue", "gift", null, action).toCompletableFuture();
        assertFalse(result.isDone()); pending.complete(FlowInvocationContract.Result.COMPLETED); assertTrue(result.join());
    }
    @Test void onceAndCooldownRewardsRemainProtectedAfterRestartAndIsolatedByPlayer() {
        for (var mode : new ConversationActionExecutor.RewardMode[] { ConversationActionExecutor.RewardMode.ONCE_PER_PUBLICATION, ConversationActionExecutor.RewardMode.COOLDOWN_PER_PLAYER }) {
            var count = new AtomicInteger(); Player player = player();
            FlowInvocationContract host = (key, root, occurrence, journal) -> { count.incrementAndGet(); return CompletableFuture.completedFuture(FlowInvocationContract.Result.COMPLETED); };
            var action = action(mode);
            assertTrue(executor(host).execute(player, "dialogue", mode.name(), null, action).toCompletableFuture().join());
            assertFalse(executor(host).execute(player, "dialogue", mode.name(), null, action).toCompletableFuture().join());
            assertTrue(executor(host).execute(player(), "dialogue", mode.name(), null, action).toCompletableFuture().join());
            assertEquals(2, count.get());
        }
    }
    @Test void failedExecutionDoesNotAutomaticallyRepeatAnAmbiguousReward() {
        var count = new AtomicInteger(); Player player = player();
        FlowInvocationContract host = (key, root, occurrence, journal) -> { count.incrementAndGet(); return CompletableFuture.completedFuture(FlowInvocationContract.Result.FAILED); };
        var action = action(ConversationActionExecutor.RewardMode.COOLDOWN_PER_PLAYER);
        assertFalse(executor(host).execute(player, "dialogue", "gift", null, action).toCompletableFuture().join());
        assertFalse(executor(host).execute(player, "dialogue", "gift", null, action).toCompletableFuture().join());
        assertEquals(1, count.get());
    }
    @Test void refusalBeforeExecutionDoesNotConsumeAOnceOnlyReward() {
        Player player = player(); var action = action(ConversationActionExecutor.RewardMode.ONCE_PER_PUBLICATION);
        assertFalse(executor((key, root, occurrence, journal) -> CompletableFuture.completedFuture(FlowInvocationContract.Result.REFUSED))
            .execute(player, "dialogue", "gift", null, action).toCompletableFuture().join());
        assertTrue(executor((key, root, occurrence, journal) -> CompletableFuture.completedFuture(FlowInvocationContract.Result.COMPLETED))
            .execute(player, "dialogue", "gift", null, action).toCompletableFuture().join());
    }

    @Test void receiptIdentityCannotCollideAcrossDialogueAndNodeBoundaries() {
        Player player = player(); var action = action(ConversationActionExecutor.RewardMode.ONCE_PER_PUBLICATION);
        FlowInvocationContract host = (key, root, occurrence, journal) -> CompletableFuture.completedFuture(FlowInvocationContract.Result.COMPLETED);
        assertTrue(executor(host).execute(player, "a:b", "c", null, action).toCompletableFuture().join());
        assertTrue(executor(host).execute(player, "a", "b:c", null, action).toCompletableFuture().join());
        assertFalse(executor(host).execute(player, "a:b", "c", null, action).toCompletableFuture().join());
    }

    /** A published graph whose root is the given start entry; every call is recorded. */
    private static FlowInvocationContract rooted(String entry, List<EventOccurrence> calls, FlowInvocationContract.Result result) {
        return new FlowInvocationContract() {
            @Override public String eventEntry(String graphKey, String eventNodeId) { return entry; }
            @Override public CompletionStage<Result> invoke(String graphKey, String eventNodeId, EventOccurrence occurrence, InvocationJournal journal) {
                calls.add(occurrence); return CompletableFuture.completedFuture(result);
            }
        };
    }

    @Test void speakerStartEntryReceivesTheSessionSpeakerAsTheNpcContext() {
        Player player = player(); var calls = new ArrayList<EventOccurrence>();
        var executor = executor(rooted("theatron:conversation.speaker-called", calls, FlowInvocationContract.Result.COMPLETED));
        assertTrue(executor.execute(player, "dialogue", "gesture", "actor:ada", action(ConversationActionExecutor.RewardMode.ALWAYS)).toCompletableFuture().join());
        assertEquals(player.getUniqueId(), calls.getFirst().getPlayerId());
        assertEquals(Map.of("theatron:gameplay.npc", new EntryValue.ReferenceValue("theatron:npc", "actor:ada")), calls.getFirst().getValues());
    }

    @Test void calledStartEntryStillRunsWithAnEmptyContextWhateverTheSpeaker() {
        for (String entry : new String[] { "theatron:logic.called", null }) {
            var calls = new ArrayList<EventOccurrence>();
            var executor = executor(rooted(entry, calls, FlowInvocationContract.Result.COMPLETED));
            assertTrue(executor.execute(player(), "dialogue", "gift", "actor:ada", action(ConversationActionExecutor.RewardMode.ALWAYS)).toCompletableFuture().join());
            assertTrue(executor.execute(player(), "dialogue", "gift", null, action(ConversationActionExecutor.RewardMode.ALWAYS)).toCompletableFuture().join());
            assertEquals(2, calls.size());
            for (var call : calls) { assertEquals("out", call.getOutput()); assertEquals(Map.of(), call.getValues()); }
        }
    }

    @Test void speakerProgramWithoutASpeakerIsRefusedBeforeExecutionAndKeepsItsOnceOnlyReward() {
        Player player = player(); var calls = new ArrayList<EventOccurrence>();
        var executor = executor(rooted("theatron:conversation.speaker-called", calls, FlowInvocationContract.Result.COMPLETED));
        var action = action(ConversationActionExecutor.RewardMode.ONCE_PER_PUBLICATION);
        assertFalse(executor.execute(player, "dialogue", "gesture", null, action).toCompletableFuture().join());
        assertTrue(calls.isEmpty());
        assertTrue(executor.execute(player, "dialogue", "gesture", "actor:ada", action).toCompletableFuture().join());
        assertEquals(1, calls.size());
    }
}
