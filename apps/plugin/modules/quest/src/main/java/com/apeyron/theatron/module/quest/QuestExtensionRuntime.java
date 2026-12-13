package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.quest.QuestEventsContract;
import com.apeyron.theatron.api.quest.QuestReadContract;
import com.apeyron.theatron.api.quest.QuestRuntime;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.BiFunction;

/** Public view of the Quest module's state and fresh transitions; no alternative progression engine. */
final class QuestExtensionRuntime implements QuestReadContract, QuestEventsContract, AutoCloseable {
    static final int MAX_SUBSCRIPTIONS = 512, MAX_PENDING = 256;
    private final BiFunction<UUID, String, Snapshot> read;
    private final Function<String, Object> definition;
    private final BooleanSupplier serverThread;
    private final Consumer<Runnable> schedule;
    private final Consumer<Throwable> failure;
    private final CopyOnWriteArrayList<Subscription> subscriptions = new CopyOnWriteArrayList<>();
    private final AtomicInteger pending = new AtomicInteger();
    private final Registration updates, completions;
    private volatile boolean active = true;

    QuestExtensionRuntime(QuestRuntime source, BiFunction<UUID, String, Snapshot> read,
                          Function<String, Object> definition, BooleanSupplier serverThread,
                          Consumer<Runnable> schedule, Consumer<Throwable> failure) {
        this.read = Objects.requireNonNull(read); this.definition = Objects.requireNonNull(definition);
        this.serverThread = Objects.requireNonNull(serverThread); this.schedule = Objects.requireNonNull(schedule);
        this.failure = Objects.requireNonNull(failure);
        updates = source.subscribe(this::updated);
        completions = source.subscribeCompletions(value -> emit(new Occurrence(Kind.COMPLETED, value.playerId(),
            reference(value.questKey()), "", 0, 0, value.occurrenceId())));
    }

    @Override public Snapshot read(UUID playerId, RuntimeResourceReference quest) {
        requireActive(); requireReference(quest); Objects.requireNonNull(playerId, "playerId");
        return read.apply(playerId, quest.key());
    }

    @Override public Registration subscribe(Kind kind, RuntimeResourceReference quest, Consumer<Occurrence> listener) {
        requireActive(); requireReference(quest);
        Objects.requireNonNull(kind, "kind"); Objects.requireNonNull(listener, "listener");
        if (subscriptions.size() >= MAX_SUBSCRIPTIONS) throw new IllegalStateException("Quest subscription budget exceeded");
        var subscription = new Subscription(kind, quest, listener);
        subscriptions.add(subscription);
        return () -> { requireThread(); subscriptions.remove(subscription); };
    }

    private void updated(QuestRuntime.ProjectionUpdate update) {
        for (var transition : update.transitions()) {
            emit(new Occurrence(Kind.STATUS_CHANGED, update.playerId(), reference(transition.questKey()), "", 0, 0, ""));
            if (transition.to() == QuestRuntime.Status.ACTIVE)
                emit(new Occurrence(Kind.STARTED, update.playerId(), reference(transition.questKey()), "", 0, 0, ""));
        }
        for (var transition : update.objectiveTransitions()) {
            if (transition.progress() != transition.previousProgress())
                emit(new Occurrence(Kind.OBJECTIVE_PROGRESSED, update.playerId(), reference(transition.questKey()),
                    transition.objectiveKey(), transition.previousProgress(), transition.progress(), ""));
            if (transition.completed() && !transition.previousCompleted())
                emit(new Occurrence(Kind.OBJECTIVE_COMPLETED, update.playerId(), reference(transition.questKey()),
                    transition.objectiveKey(), transition.previousProgress(), transition.progress(), ""));
        }
    }

    private void emit(Occurrence occurrence) {
        if (!active) return;
        var recipients = subscriptions.stream().filter(s -> s.kind == occurrence.kind() && s.quest.equals(occurrence.quest())).toList();
        if (recipients.isEmpty()) return;
        Object token = definition.apply(occurrence.quest().key());
        if (token == null) return;
        if (pending.incrementAndGet() > MAX_PENDING) {
            pending.decrementAndGet(); failure.accept(new IllegalStateException("Quest event queue budget exceeded")); return;
        }
        var started = new java.util.concurrent.atomic.AtomicBoolean();
        try {
            schedule.accept(() -> {
                started.set(true);
                pending.decrementAndGet();
                requireThread();
                if (!active || definition.apply(occurrence.quest().key()) != token) return;
                for (var recipient : recipients) {
                    if (!active) return;
                    if (!subscriptions.contains(recipient)) continue;
                    try { recipient.listener.accept(occurrence); }
                    catch (RuntimeException error) { failure.accept(error); }
                }
            });
        } catch (RuntimeException error) { if (!started.get()) pending.decrementAndGet(); failure.accept(error); }
    }

    private static RuntimeResourceReference reference(String key) { return new RuntimeResourceReference(QUEST_KIND, key); }
    private static void requireReference(RuntimeResourceReference reference) {
        if (!QUEST_KIND.equals(Objects.requireNonNull(reference).kind())) throw new IllegalArgumentException("Quest reference required");
    }
    private void requireThread() { if (!serverThread.getAsBoolean()) throw new IllegalStateException("Quest contracts require the server thread"); }
    private void requireActive() { requireThread(); if (!active) throw new IllegalStateException("Quest contracts are closed"); }
    @Override public void close() {
        requireThread(); active = false; subscriptions.clear(); updates.close(); completions.close();
    }
    private static final class Subscription {
        final Kind kind; final RuntimeResourceReference quest; final Consumer<Occurrence> listener;
        Subscription(Kind kind, RuntimeResourceReference quest, Consumer<Occurrence> listener) {
            this.kind = kind; this.quest = quest; this.listener = listener;
        }
    }
}
