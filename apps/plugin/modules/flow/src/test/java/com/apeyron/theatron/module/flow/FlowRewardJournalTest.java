package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.extensions.sdk.host.InvocationJournal.Admission;
import com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.io.File;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import static org.junit.jupiter.api.Assertions.*;

class FlowRewardJournalTest {
    @TempDir File directory;
    private final UUID player = UUID.randomUUID();
    private final AtomicLong clock = new AtomicLong(1000);
    private FlowRewardJournal journal(String owner, long cooldown) {
        return new FlowRewardJournal(new FlowStateStore(directory), Runnable::run, player, owner,
            Map.of("reward", new FlowRewardJournal.Policy("authored:gift", cooldown)), clock::get);
    }
    @Test void onceRewardIsSharedAcrossRootsAndSurvivesRestart() {
        try (var first = journal("npc:a", 0)) {
            assertEquals(Admission.Execute.INSTANCE, first.begin("root-a", "reward").toCompletableFuture().join());
            assertTrue(first.complete("root-a", new ExecutionOutcome.Completed("out", Map.of()), Map.of()).toCompletableFuture().join());
        }
        try (var second = journal("npc:a", 0); var other = journal("npc:b", 0)) {
            assertEquals(Admission.StopBranch.INSTANCE, second.begin("root-b", "reward").toCompletableFuture().join());
            assertEquals(Admission.Execute.INSTANCE, second.begin("sibling", "message").toCompletableFuture().join());
            assertEquals(Admission.Execute.INSTANCE, other.begin("root-a", "reward").toCompletableFuture().join());
        }
    }
    @Test void cooldownStartsAfterEffectCompletionAndCanRunAgain() {
        try (var first = journal("npc:a", 10)) {
            assertEquals(Admission.Execute.INSTANCE, first.begin("first", "reward").toCompletableFuture().join());
            clock.set(5000);
            assertTrue(first.complete("first", new ExecutionOutcome.Completed("out", Map.of()), Map.of()).toCompletableFuture().join());
        }
        clock.set(14999);
        try (var second = journal("npc:a", 10)) {
            assertEquals(Admission.StopBranch.INSTANCE, second.begin("early", "reward").toCompletableFuture().join());
            clock.set(15000);
            assertEquals(Admission.Execute.INSTANCE, second.begin("later", "reward").toCompletableFuture().join());
        }
    }
    @Test void interruptedEffectIsAmbiguousAndCannotBeRepeatedAfterRestart() {
        var first = journal("npc:a", 10);
        assertEquals(Admission.Execute.INSTANCE, first.begin("pending", "reward").toCompletableFuture().join());
        first.close(); clock.set(100000);
        assertEquals(Admission.Refuse.INSTANCE, first.begin("late", "message").toCompletableFuture().join());
        try (var restarted = journal("npc:a", 10)) {
            assertEquals(Admission.StopBranch.INSTANCE, restarted.begin("retry", "reward").toCompletableFuture().join());
        }
    }
}
