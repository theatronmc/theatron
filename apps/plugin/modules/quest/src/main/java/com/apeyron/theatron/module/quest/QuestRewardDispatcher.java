package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.content.ContentProvider;
import org.bukkit.entity.Player;

import java.util.ArrayDeque;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;
import java.util.function.Function;

/** Serial, bounded delivery lane for each player. */
final class QuestRewardDispatcher {
    static final int MAX_QUEUED_PER_PLAYER = 32;
    private final StoryStateRuntime story;
    private final Consumer<Runnable> mainThread;
    private final Consumer<Throwable> failure;
    private final Function<UUID, Player> players;
    private final Consumer<UUID> refill;
    private final QuestRewardStrategyRegistry strategies;
    private final ConcurrentHashMap<UUID, PlayerQueue> queues = new ConcurrentHashMap<>();

    QuestRewardDispatcher(StoryStateRuntime story, Consumer<Runnable> mainThread,
                          Consumer<Throwable> failure, Function<UUID, Player> players,
                          Consumer<UUID> refill) {
        this(story, mainThread, failure, players, refill, () -> null);
    }

    QuestRewardDispatcher(StoryStateRuntime story, Consumer<Runnable> mainThread,
                          Consumer<Throwable> failure, Function<UUID, Player> players,
                          Consumer<UUID> refill, java.util.function.Supplier<ContentProvider> content) {
        this.story = story;
        this.mainThread = mainThread;
        this.failure = failure;
        this.players = players;
        this.refill = refill;
        this.strategies = new QuestRewardStrategyRegistry(content);
    }

    boolean dispatch(UUID playerId, QuestReward reward, String receiptId) {
        java.util.concurrent.atomic.AtomicBoolean accepted = new java.util.concurrent.atomic.AtomicBoolean();
        java.util.concurrent.atomic.AtomicBoolean start = new java.util.concurrent.atomic.AtomicBoolean();
        PlayerQueue queue = queues.compute(playerId, (ignored, existing) -> {
            PlayerQueue candidate = existing == null ? new PlayerQueue() : existing;
            synchronized (candidate) {
                if (candidate.receipts.contains(receiptId)) {
                    accepted.set(true);
                    return candidate;
                }
                if (candidate.pending.size() >= MAX_QUEUED_PER_PLAYER) return candidate;
                candidate.pending.addLast(new Delivery(reward, receiptId));
                candidate.receipts.add(receiptId);
                accepted.set(true);
                if (!candidate.running) {
                    candidate.running = true;
                    start.set(true);
                }
            }
            return candidate;
        });
        if (start.get()) mainThread.accept(() -> processHead(playerId, queue));
        return accepted.get();
    }

    private void processHead(UUID playerId, PlayerQueue queue) {
        Delivery delivery;
        synchronized (queue) { delivery = queue.pending.peekFirst(); }
        if (delivery == null) {
            finishEmpty(playerId, queue);
            return;
        }
        Player available = players.apply(playerId);
        if (available == null || !available.isOnline()) {
            finish(playerId, queue, delivery, false);
            return;
        }
        story.markRewardDelivering(delivery.receiptId()).whenComplete((claimed, claimError) ->
            mainThread.accept(() -> afterClaim(playerId, queue, delivery, claimed, claimError)));
    }

    private void afterClaim(UUID playerId, PlayerQueue queue, Delivery delivery,
                            Boolean claimed, Throwable claimError) {
        if (claimError != null) {
            failure.accept(unwrap(claimError));
            // Continue work already loaded in this lane, but do not query the
            // still-unavailable ledger and turn a storage outage into a hot loop.
            finish(playerId, queue, delivery, false);
            return;
        }
        if (!Boolean.TRUE.equals(claimed)) {
            finish(playerId, queue, delivery, true);
            return;
        }
        Player player = players.apply(playerId);
        if (player == null || !player.isOnline()) {
            story.reauthorizeReward(delivery.receiptId()).whenComplete((ignored, error) ->
                mainThread.accept(() -> {
                    if (error != null) failure.accept(unwrap(error));
                    finish(playerId, queue, delivery, error == null);
                }));
            return;
        }
        try {
            strategies.deliver(delivery.receiptId(), player, delivery.reward());
            persistOutcome(playerId, queue, delivery, true, null);
        } catch (RuntimeException error) {
            failure.accept(error);
            persistOutcome(playerId, queue, delivery, false, error.getMessage());
        }
    }

    private void persistOutcome(UUID playerId, PlayerQueue queue, Delivery delivery,
                                boolean applied, String detail) {
        story.completeReward(delivery.receiptId(), applied, detail).whenComplete((ignored, error) ->
            mainThread.accept(() -> {
                if (error != null) failure.accept(unwrap(error));
                finish(playerId, queue, delivery, error == null);
            }));
    }

    private void finish(UUID playerId, PlayerQueue queue, Delivery expected, boolean shouldRefill) {
        boolean hasNext;
        synchronized (queue) {
            Delivery head = queue.pending.peekFirst();
            if (head == null || !head.receiptId().equals(expected.receiptId())) return;
            queue.pending.removeFirst();
            queue.receipts.remove(expected.receiptId());
            hasNext = !queue.pending.isEmpty();
            if (!hasNext) queue.running = false;
        }
        if (hasNext) mainThread.accept(() -> processHead(playerId, queue));
        else removeIfIdle(playerId, queue);
        if (shouldRefill) refill.accept(playerId);
    }

    private void finishEmpty(UUID playerId, PlayerQueue queue) {
        synchronized (queue) { queue.running = false; }
        removeIfIdle(playerId, queue);
    }

    private void removeIfIdle(UUID playerId, PlayerQueue expected) {
        queues.computeIfPresent(playerId, (ignored, current) -> {
            if (current != expected) return current;
            synchronized (current) {
                return !current.running && current.pending.isEmpty() ? null : current;
            }
        });
    }

    private static Throwable unwrap(Throwable error) {
        return error instanceof java.util.concurrent.CompletionException && error.getCause() != null
            ? error.getCause() : error;
    }

    private record Delivery(QuestReward reward, String receiptId) {}
    private static final class PlayerQueue {
        private final ArrayDeque<Delivery> pending = new ArrayDeque<>();
        private final Set<String> receipts = new HashSet<>();
        private boolean running;
    }
}
