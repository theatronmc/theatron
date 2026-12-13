package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.quest.QuestEventsContract;
import com.apeyron.theatron.api.quest.QuestReadContract;
import com.apeyron.theatron.api.quest.QuestRuntime;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.any;

final class QuestExtensionRuntimeTest {
    @Test void completionIsDeliveredOnServerThreadAndNeverReplayedToLateSubscribers() throws Exception {
        var f = new Fixture(); var events = new ArrayList<QuestEventsContract.Occurrence>();
        f.runtime.subscribe(QuestEventsContract.Kind.COMPLETED, f.quest, events::add);
        Thread worker = new Thread(() -> f.completion.accept(f.completed())); worker.start(); worker.join();
        assertTrue(events.isEmpty());
        var late = new ArrayList<QuestEventsContract.Occurrence>();
        f.runtime.subscribe(QuestEventsContract.Kind.COMPLETED, f.quest, late::add);
        f.drain();
        assertEquals(1, events.size()); assertEquals("completion-1", events.getFirst().completionId());
        assertTrue(late.isEmpty()); f.runtime.close();
    }

    @Test void cancellationReplacementAndCloseFencePendingDelivery() {
        for (String mode : List.of("cancel", "replace", "close")) {
            var f = new Fixture(); var events = new ArrayList<QuestEventsContract.Occurrence>();
            Registration handle = f.runtime.subscribe(QuestEventsContract.Kind.COMPLETED, f.quest, events::add);
            f.completion.accept(f.completed());
            switch (mode) {
                case "cancel" -> handle.close();
                case "replace" -> f.definitions.put(f.quest.key(), new Object());
                default -> f.runtime.close();
            }
            f.drain(); assertTrue(events.isEmpty(), mode); f.runtime.close();
        }
    }

    @Test void duplicateSubscriptionsAreIndependentAndFailuresAreIsolated() {
        var f = new Fixture(); var events = new ArrayList<QuestEventsContract.Occurrence>();
        Consumer<QuestEventsContract.Occurrence> listener = events::add;
        var first = f.runtime.subscribe(QuestEventsContract.Kind.COMPLETED, f.quest, listener);
        f.runtime.subscribe(QuestEventsContract.Kind.COMPLETED, f.quest, listener);
        f.runtime.subscribe(QuestEventsContract.Kind.COMPLETED, f.quest, ignored -> { throw new IllegalArgumentException("listener"); });
        first.close(); f.completion.accept(f.completed()); f.drain();
        assertEquals(1, events.size()); assertEquals(1, f.failures.size()); f.runtime.close();
    }

    @Test void objectiveTransitionsExposeProgressAndCompletionWithoutInventingQuestCompletion() {
        var f = new Fixture(); var events = new ArrayList<QuestEventsContract.Occurrence>();
        for (var kind : QuestEventsContract.Kind.values()) f.runtime.subscribe(kind, f.quest, events::add);
        f.update.accept(new QuestRuntime.ProjectionUpdate(f.player, new QuestRuntime.PlayerProjection(Optional.empty(), 1),
            List.of(new QuestRuntime.Transition(f.quest.key(), "Quest", QuestRuntime.Status.INACTIVE, QuestRuntime.Status.ACTIVE)),
            List.of(new QuestRuntime.ObjectiveTransition(f.quest.key(), "objective:first", 0, 1, false, true))));
        f.drain();
        assertEquals(List.of(QuestEventsContract.Kind.STATUS_CHANGED, QuestEventsContract.Kind.STARTED,
            QuestEventsContract.Kind.OBJECTIVE_PROGRESSED, QuestEventsContract.Kind.OBJECTIVE_COMPLETED), events.stream().map(QuestEventsContract.Occurrence::kind).toList());
        assertEquals(1, events.getLast().progress()); f.runtime.close();
    }

    @Test void readsAreScopedAndDoNotCreateAPlayerProjectionAndAdmissionIsBounded() {
        var f = new Fixture();
        assertEquals(QuestRuntime.Status.ACTIVE, f.runtime.read(f.player, f.quest).status());
        verify(f.source, never()).projection(any());
        assertThrows(IllegalArgumentException.class, () -> f.runtime.read(f.player, new RuntimeResourceReference("theatron:variable", "story:bad")));
        f.serverThread.set(false); assertThrows(IllegalStateException.class, () -> f.runtime.read(f.player, f.quest));
        f.serverThread.set(true);
        for (int i = 0; i < QuestExtensionRuntime.MAX_SUBSCRIPTIONS; i++) f.runtime.subscribe(QuestEventsContract.Kind.COMPLETED, f.quest, ignored -> {});
        assertThrows(IllegalStateException.class, () -> f.runtime.subscribe(QuestEventsContract.Kind.COMPLETED, f.quest, ignored -> {}));
        for (int i = 0; i <= QuestExtensionRuntime.MAX_PENDING; i++) f.completion.accept(f.completed());
        assertEquals(QuestExtensionRuntime.MAX_PENDING, f.tasks.size()); assertEquals(1, f.failures.size());
        f.runtime.close(); f.drain(); assertThrows(IllegalStateException.class, () -> f.runtime.read(f.player, f.quest));
    }

    private static final class Fixture {
        final QuestRuntime source = mock(QuestRuntime.class);
        final UUID player = UUID.randomUUID();
        final RuntimeResourceReference quest = new RuntimeResourceReference("theatron:quest", "quest:first");
        final HashMap<String, Object> definitions = new HashMap<>();
        final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        final ArrayList<Throwable> failures = new ArrayList<>();
        final AtomicBoolean serverThread = new AtomicBoolean(true);
        Consumer<QuestRuntime.Completion> completion;
        Consumer<QuestRuntime.ProjectionUpdate> update;
        final QuestExtensionRuntime runtime;
        Fixture() {
            definitions.put(quest.key(), new Object());
            when(source.subscribe(any())).thenAnswer(call -> { update = call.getArgument(0); return (Registration) () -> {}; });
            when(source.subscribeCompletions(any())).thenAnswer(call -> { completion = call.getArgument(0); return (Registration) () -> {}; });
            runtime = new QuestExtensionRuntime(source, (playerId, key) -> new QuestReadContract.Snapshot(QuestRuntime.Status.ACTIVE, List.of()),
                definitions::get, serverThread::get, tasks::add, failures::add);
        }
        QuestRuntime.Completion completed() { return new QuestRuntime.Completion(player, quest.key(), "completion-1", "cause"); }
        void drain() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }
}
