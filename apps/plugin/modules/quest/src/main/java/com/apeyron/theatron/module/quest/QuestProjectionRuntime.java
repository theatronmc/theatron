package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.story.StoryText;
import com.apeyron.theatron.api.story.StoryValues;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.content.ContentProvider;
import com.apeyron.theatron.api.quest.QuestCompletionDispatcher;
import com.apeyron.theatron.api.quest.QuestRuntime;
import com.apeyron.theatron.api.story.StoryState;

import java.util.ArrayList;
import java.util.ArrayDeque;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.NavigableSet;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentSkipListSet;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Consumer;

final class QuestProjectionRuntime implements QuestRuntime, com.apeyron.theatron.api.quest.QuestCompletionRewardDelivery {
    private static final int EXTERNAL_REFRESH_BUDGET = 8;
    /** Viewers rebuilt per tick after a server-scope Story change; the rest carry to the next tick. */
    static final int SERVER_FLUSH_BUDGET = 64;
    private final StoryState story;
    private volatile Map<String, QuestDefinition> definitions = Map.of();
    private volatile Map<String, List<ObjectiveRef<QuestDefinition.KillObjective>>> kills = Map.of();
    private volatile Map<String, List<ObjectiveRef<QuestDefinition.KillObjective>>> killGroups = Map.of();
    private volatile Map<String, List<ObjectiveRef<QuestDefinition.NpcObjective>>> npcs = Map.of();
    private volatile Map<QuestDefinition.LocationTarget, List<ObjectiveRef<QuestDefinition.ReachLocationObjective>>> locations = Map.of();
    private final ConcurrentHashMap<UUID, PlayerProjection> projections = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<UUID, Map<String, String>> displayLines = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<UUID, Map<String, DerivedState>> derivedStates = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<UUID, Map<String, DerivedState>> eventDerivedStates = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<UUID, String> tracked = new ConcurrentHashMap<>();
    private final NavigableSet<UUID> knownPlayers = new ConcurrentSkipListSet<>();
    private final Set<UUID> resolvedExternalBaselines = ConcurrentHashMap.newKeySet();
    /** Objectives whose progress operand already logged a missing/non-integer warning this activation. */
    private final Set<String> progressWarnings = ConcurrentHashMap.newKeySet();
    private final ArrayDeque<UUID> externalRefreshQueue = new ArrayDeque<>();
    /** Viewers a server-scope change made dirty, flushed once per tick (ADR-0137 §6). */
    private final java.util.LinkedHashSet<UUID> serverDirty = new java.util.LinkedHashSet<>();
    private final java.util.concurrent.atomic.AtomicBoolean serverFlushScheduled = new java.util.concurrent.atomic.AtomicBoolean();
    /** The last External Value text each viewer saw, shown between External refreshes (ADR-0083 cadence). */
    private final ConcurrentHashMap<UUID, ConcurrentHashMap<String, String>> externalTexts = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<KillKey, KillQueue> killQueues = new ConcurrentHashMap<>();
    private final CopyOnWriteArrayList<Consumer<ProjectionUpdate>> subscribers = new CopyOnWriteArrayList<>();
    private final CopyOnWriteArrayList<Consumer<Completion>> completionSubscribers = new CopyOnWriteArrayList<>();
    private final AtomicLong revisions = new AtomicLong();
    private Registration storySubscription = () -> {};
    private final java.util.function.Consumer<Runnable> scheduler;
    private final java.util.function.Consumer<Throwable> mutationFailure;
    /** Dedicated channel for once-per-activation display warnings — never a mutation failure. */
    private final java.util.function.Consumer<String> displayWarning;
    private final StoryStateRuntime durableStory;
    private final QuestRewardDispatcher rewardDispatcher;
    private volatile QuestCompletionDispatcher completionDispatcher;
    private final ConcurrentHashMap<String, QuestCompletionDispatcher.CommittedCompletion> pendingCompletions = new ConcurrentHashMap<>();
    private final Set<String> dispatchedCompletions = ConcurrentHashMap.newKeySet();
    private final Set<String> dispatchingCompletions = ConcurrentHashMap.newKeySet();
    /** Bumped by a global Story State reset: a dispatch started before it cannot settle the re-completion. */
    private final java.util.concurrent.atomic.AtomicLong completionGeneration = new java.util.concurrent.atomic.AtomicLong();
    private volatile boolean closed;

    QuestProjectionRuntime(StoryState story) { this(story, Runnable::run, ignored -> {}, ignored -> null); }
    QuestProjectionRuntime(StoryState story, java.util.function.Consumer<Runnable> scheduler,
                           java.util.function.Consumer<Throwable> mutationFailure) {
        this(story, scheduler, mutationFailure, ignored -> null);
    }
    QuestProjectionRuntime(StoryState story, java.util.function.Consumer<Runnable> scheduler,
                           java.util.function.Consumer<Throwable> mutationFailure,
                           java.util.function.Function<UUID, org.bukkit.entity.Player> players) {
        this(story, scheduler, mutationFailure, players, () -> null);
    }
    QuestProjectionRuntime(StoryState story, java.util.function.Consumer<Runnable> scheduler,
                           java.util.function.Consumer<Throwable> mutationFailure,
                           java.util.function.Function<UUID, org.bukkit.entity.Player> players,
                           java.util.function.Supplier<ContentProvider> content) {
        this(story, scheduler, mutationFailure, players, content, ignored -> {});
    }
    QuestProjectionRuntime(StoryState story, java.util.function.Consumer<Runnable> scheduler,
                           java.util.function.Consumer<Throwable> mutationFailure,
                           java.util.function.Function<UUID, org.bukkit.entity.Player> players,
                           java.util.function.Supplier<ContentProvider> content,
                           java.util.function.Consumer<String> displayWarning) {
        this.story = story; this.scheduler = scheduler;
        this.mutationFailure = mutationFailure;
        this.displayWarning = displayWarning;
        this.durableStory = story instanceof StoryStateRuntime runtime ? runtime : null;
        this.rewardDispatcher = durableStory == null ? null
            : new QuestRewardDispatcher(durableStory, scheduler, mutationFailure, players,
                this::resumeAuthorizedRewards, content);
        if (durableStory != null) {
            durableStory.transitions(this::planRewards, this::deliverAuthorizedReward);
            durableStory.completions(this::dispatchCompletion);
            durableStory.resets(this::afterStoryReset);
        }
    }

    /**
     * A global Story State reset deleted these latches (ADR-0132). The occurrence ids are
     * deterministic, so forget them here or a re-completion would be taken for a dispatched one.
     */
    private void afterStoryReset(StoryStateRuntime.ResetEvent reset) {
        if (reset.clearedCompletions().isEmpty()) return;
        completionGeneration.incrementAndGet();
        reset.clearedCompletions().forEach(completion -> {
            String occurrenceId = completion.occurrence().occurrenceId();
            pendingCompletions.remove(occurrenceId);
            dispatchedCompletions.remove(occurrenceId);
        });
        scheduler.accept(() -> knownPlayers.forEach(this::refreshAfterStoryChange));
    }

    synchronized void activate(Map<String, QuestDefinition> desired) {
        storySubscription.close();
        definitions = java.util.Collections.unmodifiableMap(new java.util.LinkedHashMap<>(desired));
        kills = index(QuestDefinition.KillObjective.class, QuestDefinition.KillObjective::entityType);
        killGroups = index(QuestDefinition.KillObjective.class, QuestDefinition.KillObjective::progressVariableKey);
        npcs = index(QuestDefinition.NpcObjective.class, QuestDefinition.NpcObjective::npcKey);
        locations = index(QuestDefinition.ReachLocationObjective.class, QuestDefinition.ReachLocationObjective::target);
        Set<String> dependencies = definitions.values().stream().flatMap(definition -> definition.dependencies().stream())
            .collect(java.util.stream.Collectors.toUnmodifiableSet());
        storySubscription = dependencies.isEmpty() ? () -> {} : story.subscribe(dependencies, change -> {
            if (change.playerId() == null) serverChanged();
            else scheduler.accept(() -> refreshAfterStoryChange(change.playerId()));
        });
        projections.clear();
        displayLines.clear();
        derivedStates.clear();
        eventDerivedStates.clear();
        resolvedExternalBaselines.clear();
        externalTexts.clear();
        synchronized (serverDirty) { serverDirty.clear(); }
        progressWarnings.clear();
        killQueues.clear();
        tracked.entrySet().removeIf(entry -> !definitions.containsKey(entry.getValue()));
        if (durableStory != null) durableStory.completionSnapshot().forEach(this::queueCompletion);
        knownPlayers.forEach(playerId -> {
            rebuild(playerId, false, false);
            resumeAuthorizedRewards(playerId);
        });
        pendingCompletions.values().forEach(this::tryDispatchCompletion);
    }

    Map<String, QuestDefinition> definitions() { return definitions; }

    @Override public PlayerProjection projection(UUID playerId) {
        registerPlayer(playerId);
        if (!projections.containsKey(playerId) || definitions.values().stream().anyMatch(QuestDefinition::readsExternalValues)) rebuild(playerId, true, false);
        return projections.get(playerId);
    }
    @Override public Optional<PlayerProjection> cachedProjection(UUID playerId) { return Optional.ofNullable(projections.get(playerId)); }
    @Override public List<UUID> cachedPlayerIdsAfter(UUID afterExclusive, int limit) {
        if (limit < 1) return List.of();
        var candidates = afterExclusive == null ? knownPlayers : knownPlayers.tailSet(afterExclusive, false);
        List<UUID> page = new ArrayList<>(limit);
        for (UUID playerId : candidates) {
            page.add(playerId);
            if (page.size() == limit) break;
        }
        return List.copyOf(page);
    }

    @Override public Optional<String> objectiveLine(UUID playerId, String questAlias, String objectiveAlias) {
        projection(playerId);
        return cachedObjectiveLine(playerId, questAlias, objectiveAlias);
    }
    @Override public Optional<String> cachedObjectiveLine(UUID playerId, String questAlias, String objectiveAlias) {
        return Optional.ofNullable(displayLines.getOrDefault(playerId, Map.of()).get(questAlias + ":" + objectiveAlias));
    }

    @Override public Registration subscribe(Consumer<ProjectionUpdate> consumer) {
        subscribers.add(consumer);
        return () -> subscribers.remove(consumer);
    }

    @Override public Registration subscribeCompletions(Consumer<Completion> consumer) {
        completionSubscribers.add(consumer);
        return () -> completionSubscribers.remove(consumer);
    }

    void playerAvailable(UUID playerId) {
        registerPlayer(playerId);
        rebuild(playerId, false, false);
        if (!definitions.isEmpty()) resumeAuthorizedRewards(playerId);
        pendingCompletions.values().stream()
            .filter(completion -> completion.occurrence().playerId().equals(playerId))
            .forEach(this::tryDispatchCompletion);
    }

    private List<StoryStateDatabase.TransitionRequest> planRewards(
        StoryState.Mutation mutation, StoryStateDatabase.ValueChange change
    ) {
        if (mutation.playerId() == null) return List.of();
        List<StoryStateDatabase.TransitionRequest> requests = new ArrayList<>();
        for (QuestDefinition quest : definitions.values()) {
            // External values are installation-bound and may only be resolved on the
            // server thread. Reward-bearing root completion cannot depend on them,
            // while reward-free external completion retains the refresh projection path.
            if (!quest.completionExternalDependencies().isEmpty()) continue;
            if (!quest.dependencies().contains(mutation.variableKey())) continue;
            boolean before = QuestConditionEvaluator.evaluateWithValue(
                story, mutation.playerId(), quest.completion(), mutation.variableKey(), change.before());
            boolean after = QuestConditionEvaluator.evaluateWithValue(
                story, mutation.playerId(), quest.completion(), mutation.variableKey(), change.after());
            if (before || !after) continue;
            requests.add(StoryStateDatabase.TransitionRequest.completion(
                quest.key(), quest.completionPlan()));
            int rewardOrder = 0;
            for (QuestCompletionDispatcher.ActionDescriptor action : quest.completionPlan().actions()) {
                if (!action.nodeType().startsWith("action.quest-reward-")) continue;
                QuestReward reward = QuestReward.fromAction(action);
                requests.add(StoryStateDatabase.TransitionRequest.reward(
                    reward, quest.key(), quest.completionPlan(), rewardOrder++));
            }
        }
        return List.copyOf(requests);
    }

    void completionDispatcher(QuestCompletionDispatcher dispatcher) {
        this.completionDispatcher = dispatcher;
        if (dispatcher == null) return;
        if (durableStory != null) durableStory.completionSnapshot().forEach(this::queueCompletion);
        pendingCompletions.values().forEach(this::tryDispatchCompletion);
    }

    private void dispatchCompletion(QuestCompletionDispatcher.CommittedCompletion completion) {
        queueCompletion(completion);
        QuestCompletionDispatcher.CompletionOccurrence occurrence = completion.occurrence();
        Completion update = new Completion(occurrence.playerId(), occurrence.questKey(), occurrence.occurrenceId(), occurrence.occurrenceId());
        completionSubscribers.forEach(consumer -> consumer.accept(update));
        tryDispatchCompletion(completion);
    }

    private void queueCompletion(QuestCompletionDispatcher.CommittedCompletion completion) {
        // Empty plans have no runtime work. Do not synthesize a historical dispatch
        // during activation; quest-completed events are emitted only for fresh latches.
        if (completion.plan().actions().isEmpty()) return;
        if (!dispatchedCompletions.contains(completion.occurrence().occurrenceId())) {
            pendingCompletions.putIfAbsent(completion.occurrence().occurrenceId(), completion);
        }
    }

    private void tryDispatchCompletion(QuestCompletionDispatcher.CommittedCompletion completion) {
        QuestCompletionDispatcher dispatcher = completionDispatcher;
        if (dispatcher == null || closed) return;
        String occurrenceId = completion.occurrence().occurrenceId();
        if (dispatchedCompletions.contains(occurrenceId) || !dispatchingCompletions.add(occurrenceId)) return;
        try {
            // Admission can race an earlier callback or module shutdown. Never start a second
            // plan while the first is waiting for an asynchronous action or durable receipt.
            if (closed || dispatchedCompletions.contains(occurrenceId)) {
                dispatchingCompletions.remove(occurrenceId);
                return;
            }
            long generation = completionGeneration.get();
            dispatcher.dispatch(completion).whenComplete((ignored, error) -> {
                boolean stale = generation != completionGeneration.get();
                try {
                    if (error != null) {
                        mutationFailure.accept(unwrap(error));
                        return;
                    }
                    if (!stale && (ignored == QuestCompletionDispatcher.DispatchResult.ACCEPTED
                        || ignored == QuestCompletionDispatcher.DispatchResult.DUPLICATE)
                        && stillCommitted(completion)) {
                        dispatchedCompletions.add(occurrenceId);
                        pendingCompletions.remove(occurrenceId, completion);
                    }
                } finally {
                    dispatchingCompletions.remove(occurrenceId);
                    // A re-completion committed while this pre-reset run held the slot was refused
                    // admission; start it now instead of waiting for the next join or publication.
                    if (stale && durableStory != null) durableStory.completion(
                            completion.occurrence().playerId(), completion.occurrence().questKey())
                        .filter(current -> current.occurrence().occurrenceId().equals(occurrenceId))
                        .ifPresent(this::tryDispatchCompletion);
                }
            });
        } catch (RuntimeException error) {
            dispatchingCompletions.remove(occurrenceId);
            mutationFailure.accept(error);
        }
    }

    /** A dispatch that settles after a reset cleared its latch must not block the next completion. */
    private boolean stillCommitted(QuestCompletionDispatcher.CommittedCompletion completion) {
        return durableStory == null || durableStory.completion(
            completion.occurrence().playerId(), completion.occurrence().questKey()).filter(completion::equals).isPresent();
    }

    private void deliverAuthorizedReward(StoryStateRuntime.ClaimedTransitionEvent event) {
        if (event.rewardKey() == null || rewardDispatcher == null) return;
        if (event.questKey() != null) return;
        // Concurrent mutation callbacks and join recovery share the durable
        // receipt ledger as their one ordering source.
        resumeAuthorizedRewards(event.playerId());
    }

    @Override
    public java.util.concurrent.CompletionStage<com.apeyron.theatron.api.quest.QuestCompletionRewardDelivery.DispatchResult> request(
        QuestCompletionDispatcher.CommittedCompletion completion, String actionKey
    ) {
        if (durableStory == null || rewardDispatcher == null || actionKey == null || actionKey.isBlank()) {
            return java.util.concurrent.CompletableFuture.completedFuture(
                com.apeyron.theatron.api.quest.QuestCompletionRewardDelivery.DispatchResult.REJECTED);
        }
        boolean declared = completion.plan().actions().stream()
            .anyMatch(action -> action.key().equals(actionKey) && action.nodeType().startsWith("action.quest-reward-"));
        if (!declared) {
            return java.util.concurrent.CompletableFuture.completedFuture(
                com.apeyron.theatron.api.quest.QuestCompletionRewardDelivery.DispatchResult.REJECTED);
        }
        return durableStory.requestCompletionReward(completion, actionKey).thenApply(receipt -> {
            if (receipt == null) return com.apeyron.theatron.api.quest.QuestCompletionRewardDelivery.DispatchResult.REJECTED;
            if (!"authorized".equals(receipt.outcome())) {
                return com.apeyron.theatron.api.quest.QuestCompletionRewardDelivery.DispatchResult.DUPLICATE;
            }
            try {
                QuestReward reward = QuestReward.fromPayload(receipt.payloadVersion(), receipt.payload());
                if (!reward.key().equals(actionKey)) throw new IllegalArgumentException("Reward key does not match its completion Action");
                rewardDispatcher.dispatch(completion.occurrence().playerId(), reward, receipt.receiptId());
                // Authorization is already durable. A full in-memory lane is a
                // backpressure result, not a rejected completion: the lane's
                // refill hook will enqueue the receipt once capacity returns.
                return com.apeyron.theatron.api.quest.QuestCompletionRewardDelivery.DispatchResult.ACCEPTED;
            } catch (IllegalArgumentException invalidPayload) {
                durableStory.failAuthorizedReward(receipt.receiptId(), invalidPayload.getMessage());
                mutationFailure.accept(invalidPayload);
                return com.apeyron.theatron.api.quest.QuestCompletionRewardDelivery.DispatchResult.REJECTED;
            }
        });
    }

    private void resumeAuthorizedRewards(UUID playerId) {
        if (durableStory == null || rewardDispatcher == null) return;
        durableStory.authorizedRewards(playerId, QuestRewardDispatcher.MAX_QUEUED_PER_PLAYER)
            .whenComplete((receipts, error) -> scheduler.accept(() -> {
            if (error != null) {
                mutationFailure.accept(unwrap(error));
                return;
            }
            List<java.util.concurrent.CompletableFuture<Void>> rejectedReceipts = new ArrayList<>();
            for (StoryStateDatabase.AuthorizedReward receipt : receipts) {
                try {
                    QuestReward reward = QuestReward.fromPayload(receipt.payloadVersion(), receipt.payload());
                    if (!reward.key().equals(receipt.rewardKey())) {
                        throw new IllegalArgumentException("Quest Reward payload key does not match its receipt");
                    }
                    rewardDispatcher.dispatch(playerId, reward, receipt.receiptId());
                } catch (IllegalArgumentException invalidPayload) {
                    rejectedReceipts.add(durableStory.failAuthorizedReward(
                        receipt.receiptId(), invalidPayload.getMessage()).toCompletableFuture()
                        .whenComplete((ignored, persistenceError) -> {
                            if (persistenceError != null) mutationFailure.accept(unwrap(persistenceError));
                        }));
                    mutationFailure.accept(invalidPayload);
                }
            }
            if (!rejectedReceipts.isEmpty()) {
                java.util.concurrent.CompletableFuture.allOf(
                    rejectedReceipts.toArray(java.util.concurrent.CompletableFuture[]::new))
                    .thenRun(() -> resumeAuthorizedRewards(playerId));
            }
        }));
    }

    void playerUnavailable(UUID playerId) {
        knownPlayers.remove(playerId);
        projections.remove(playerId);
        displayLines.remove(playerId);
        derivedStates.remove(playerId);
        eventDerivedStates.remove(playerId);
        resolvedExternalBaselines.remove(playerId);
        externalTexts.remove(playerId);
        synchronized (serverDirty) { serverDirty.remove(playerId); }
        tracked.remove(playerId);
        killQueues.keySet().removeIf(key -> key.playerId().equals(playerId));
        synchronized (externalRefreshQueue) { externalRefreshQueue.removeIf(playerId::equals); }
    }

    /**
     * A server-scope change marks every known viewer dirty; one main-thread flush per tick rebuilds
     * them within {@link #SERVER_FLUSH_BUDGET}, so a burst of changes costs one rebuild per viewer.
     */
    private void serverChanged() {
        synchronized (serverDirty) { serverDirty.addAll(knownPlayers); }
        if (serverFlushScheduled.compareAndSet(false, true)) scheduler.accept(this::flushServerChanges);
    }

    void flushServerChanges() {
        serverFlushScheduled.set(false);
        List<UUID> batch = new ArrayList<>(SERVER_FLUSH_BUDGET);
        boolean remaining;
        synchronized (serverDirty) {
            var iterator = serverDirty.iterator();
            while (iterator.hasNext() && batch.size() < SERVER_FLUSH_BUDGET) { batch.add(iterator.next()); iterator.remove(); }
            remaining = !serverDirty.isEmpty();
        }
        for (UUID playerId : batch) if (knownPlayers.contains(playerId)) refreshAfterStoryChange(playerId);
        if (remaining && serverFlushScheduled.compareAndSet(false, true)) scheduler.accept(this::flushServerChanges);
    }

    void refreshExternalValues() {
        if (definitions.values().stream().noneMatch(QuestDefinition::readsExternalValues)) return;
        for (int index = 0; index < EXTERNAL_REFRESH_BUDGET; index++) {
            UUID playerId;
            synchronized (externalRefreshQueue) { playerId = externalRefreshQueue.pollFirst(); }
            if (playerId == null) return;
            if (knownPlayers.contains(playerId)) {
                try {
                    rebuild(playerId, true, resolvedExternalBaselines.contains(playerId));
                } catch (RuntimeException error) {
                    mutationFailure.accept(error);
                } finally {
                    synchronized (externalRefreshQueue) { externalRefreshQueue.addLast(playerId); }
                }
            }
        }
    }

    private void registerPlayer(UUID playerId) {
        if (!knownPlayers.add(playerId)) return;
        resolvedExternalBaselines.remove(playerId);
        synchronized (externalRefreshQueue) { externalRefreshQueue.addLast(playerId); }
    }

    void killed(UUID playerId, String entityType, String causationId) {
        Set<String> eventVariables = kills.getOrDefault(entityType, List.of()).stream()
            .filter(ref -> subscribed(playerId, ref.quest(), ref.objective()))
            .map(ref -> ref.objective().progressVariableKey()).collect(java.util.stream.Collectors.toSet());
        for (String variableKey : eventVariables) {
            List<ObjectiveRef<QuestDefinition.KillObjective>> group = killGroups.getOrDefault(variableKey, List.of()).stream()
                .filter(ref -> subscribed(playerId, ref.quest(), ref.objective())).toList();
            if (!group.isEmpty()) enqueueKill(playerId, variableKey, causationId + ":kill:" + variableKey);
        }
    }

    private void enqueueKill(UUID playerId, String variableKey, String causationId) {
        KillKey key = new KillKey(playerId, variableKey);
        KillQueue queue = killQueues.computeIfAbsent(key, ignored -> new KillQueue());
        boolean start;
        synchronized (queue) {
            queue.causationIds.addLast(causationId);
            start = !queue.running;
            queue.running = true;
        }
        if (start) drainKill(key, queue);
    }

    private void drainKill(KillKey key, KillQueue queue) {
        String causationId;
        synchronized (queue) {
            causationId = queue.causationIds.peekFirst();
            if (causationId == null) {
                queue.running = false;
                killQueues.remove(key, queue);
                return;
            }
        }
        List<ObjectiveRef<QuestDefinition.KillObjective>> group = killGroups
            .getOrDefault(key.variableKey(), List.of()).stream()
            .filter(ref -> subscribed(key.playerId(), ref.quest(), ref.objective())).toList();
        long target = group.stream().mapToLong(ref -> ref.objective().target()).max().orElse(0);
        long current = ((StoryValues.IntegerValue) story.valueFor(key.playerId(), key.variableKey())
            .orElseThrow().value()).value();
        if (current >= target) {
            synchronized (queue) { queue.causationIds.clear(); }
            drainKill(key, queue);
            return;
        }
        story.mutate(new StoryState.Mutation(key.playerId(), key.variableKey(),
            StoryState.MutationOperation.ADD, new StoryValues.IntegerValue(1), causationId))
            .whenComplete((ignored, error) -> scheduler.accept(() -> {
                if (error != null) mutationFailure.accept(unwrap(error));
                synchronized (queue) { queue.causationIds.removeFirstOccurrence(causationId); }
                drainKill(key, queue);
            }));
    }

    void interacted(UUID playerId, String npcKey, String causationId) {
        // Capture all eligibility before scheduling any mutation from this occurrence.
        var eligible = npcs.getOrDefault(npcKey, List.of()).stream().filter(ref -> eligible(playerId, ref.quest(), ref.objective())).toList();
        for (ObjectiveRef<QuestDefinition.NpcObjective> ref : eligible) {
            mutateObjective(new StoryState.Mutation(playerId, ref.objective().completionVariableKey(),
                StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true),
                causationId + ":" + ref.quest().key() + ":" + ref.objective().key()));
        }
    }

    @Override public void npcInteracted(UUID playerId, String npcKey, String causationId) {
        interacted(playerId, npcKey, causationId);
    }

    void enteredLocation(UUID playerId, QuestDefinition.LocationKind targetKind, String targetKey, String causationId) {
        QuestDefinition.LocationTarget target = new QuestDefinition.LocationTarget(targetKind, targetKey);
        var eligible = locations.getOrDefault(target, List.of()).stream().filter(ref -> eligible(playerId, ref.quest(), ref.objective())).toList();
        for (ObjectiveRef<QuestDefinition.ReachLocationObjective> ref : eligible) {
            mutateObjective(new StoryState.Mutation(playerId, ref.objective().completionVariableKey(),
                StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true),
                causationId + ":" + ref.quest().key() + ":" + ref.objective().key()));
        }
    }

    private void mutateObjective(StoryState.Mutation mutation) { observe(story.mutate(mutation)); }

    private void observe(java.util.concurrent.CompletionStage<?> mutation) {
        mutation.whenComplete((ignored, error) -> { if (error != null) mutationFailure.accept(unwrap(error)); });
    }

    private static Throwable unwrap(Throwable error) {
        return error instanceof java.util.concurrent.CompletionException && error.getCause() != null
            ? error.getCause() : error;
    }

    void close() {
        closed = true;
        storySubscription.close();
        killQueues.clear();
        subscribers.clear();
        completionSubscribers.clear();
        synchronized (externalRefreshQueue) { externalRefreshQueue.clear(); }
    }

    private boolean eligible(UUID playerId, QuestDefinition quest, QuestDefinition.Objective objective) {
        DerivedState state = eventState(playerId, quest);
        return subscribed(state, objective)
            && !state.objectives().getOrDefault(objective.key(), false);
    }

    @Override public Set<String> blockedProgressVariables(UUID playerId) {
        Set<String> blocked = new java.util.HashSet<>();
        for (QuestDefinition quest : definitions.values()) {
            if (!quest.sequentialObjectives()) continue;
            for (QuestDefinition.Objective objective : quest.objectives()) {
                String key = progressVariable(objective);
                if (key != null && (playerId == null || !eligible(playerId, quest, objective))) blocked.add(key);
            }
        }
        return Set.copyOf(blocked);
    }

    static String progressVariable(QuestDefinition.Objective objective) {
        return switch (objective) {
            case QuestDefinition.KillObjective item -> item.progressVariableKey();
            case QuestDefinition.NpcObjective item -> item.completionVariableKey();
            case QuestDefinition.ReachLocationObjective item -> item.completionVariableKey();
            default -> null;
        };
    }

    private boolean subscribed(UUID playerId, QuestDefinition quest, QuestDefinition.Objective objective) {
        return subscribed(eventState(playerId, quest), objective);
    }

    private static boolean subscribed(DerivedState state, QuestDefinition.Objective objective) {
        return state != null && state.status() == Status.ACTIVE && state.visibleObjectives().contains(objective.key());
    }

    private DerivedState eventState(UUID playerId, QuestDefinition quest) {
        if (!eventDerivedStates.containsKey(playerId)) refreshEventState(playerId);
        return eventDerivedStates.getOrDefault(playerId, Map.of()).get(quest.key());
    }

    private void refreshEventState(UUID playerId) {
        eventDerivedStates.put(playerId, derive(playerId, false));
    }

    private void refreshAfterStoryChange(UUID playerId) {
        refreshEventState(playerId);
        Map<String, DerivedState> previous = derivedStates.getOrDefault(playerId, Map.of());
        Map<String, DerivedState> eventSafe = eventDerivedStates.getOrDefault(playerId, Map.of());
        Map<String, DerivedState> merged = definitions.values().stream().collect(java.util.stream.Collectors.toUnmodifiableMap(
            QuestDefinition::key,
            definition -> definition.externalDependencies().isEmpty()
                ? eventSafe.get(definition.key())
                : previous.getOrDefault(definition.key(), eventSafe.get(definition.key()))));
        derivedStates.put(playerId, merged);
        updateTracking(playerId, previous, merged);
        PlayerProjection projection = build(playerId, merged, false);
        projections.put(playerId, projection);
        publish(playerId, projection, transitions(playerId, previous, merged), objectiveTransitions(previous, merged));
    }

    private void rebuild(UUID playerId, boolean allowExternalReads, boolean publishTransitions) {
        Map<String, DerivedState> previous = derivedStates.getOrDefault(playerId, Map.of());
        Map<String, DerivedState> current = derive(playerId, allowExternalReads);
        if (allowExternalReads) resolvedExternalBaselines.add(playerId);
        if (!allowExternalReads) eventDerivedStates.put(playerId, current);
        derivedStates.put(playerId, current);
        updateTracking(playerId, previous, current);
        PlayerProjection projection = build(playerId, current, allowExternalReads);
        projections.put(playerId, projection);
        publish(playerId, projection, publishTransitions ? transitions(playerId, previous, current) : List.of(), List.of());
    }

    private List<Transition> transitions(UUID playerId, Map<String, DerivedState> previous, Map<String, DerivedState> current) {
        return definitions.values().stream().flatMap(quest -> {
            Status from = previous.getOrDefault(quest.key(), inactive()).status();
            Status to = current.getOrDefault(quest.key(), inactive()).status();
            return from == to ? java.util.stream.Stream.empty()
                : java.util.stream.Stream.of(new Transition(quest.key(), render(playerId, quest.texts().title(), false, name -> null), from, to));
        }).toList();
    }

    /**
     * Emits objective changes from Quest's complete definition/state graph, not from the
     * currently tracked sidebar Quest. This keeps global Flow triggers correct for untracked
     * Quests and for the final objective that completes its Quest in the same mutation.
     */
    private List<com.apeyron.theatron.api.quest.QuestRuntime.ObjectiveTransition> objectiveTransitions(
        Map<String, DerivedState> previous, Map<String, DerivedState> current
    ) {
        List<com.apeyron.theatron.api.quest.QuestRuntime.ObjectiveTransition> result = new ArrayList<>();
        for (QuestDefinition quest : definitions.values()) {
            DerivedState beforeQuest = previous.getOrDefault(quest.key(), inactive());
            DerivedState afterQuest = current.getOrDefault(quest.key(), inactive());
            boolean wasRunning = beforeQuest.status() == Status.ACTIVE;
            boolean isRunning = afterQuest.status() == Status.ACTIVE || afterQuest.status() == Status.COMPLETED;
            if (!wasRunning || !isRunning) continue;
            for (QuestDefinition.Objective objective : quest.objectives()) {
                ObjectiveState before = beforeQuest.objectiveStates().get(objective.key());
                ObjectiveState after = afterQuest.objectiveStates().get(objective.key());
                if (before == null || after == null) continue;
                if (before.current() == after.current() && before.completed() == after.completed()) continue;
                result.add(new com.apeyron.theatron.api.quest.QuestRuntime.ObjectiveTransition(
                    quest.key(), objective.key(), before.current(), after.current(), before.completed(), after.completed()));
            }
        }
        return List.copyOf(result);
    }

    private static DerivedState inactive() { return new DerivedState(Status.INACTIVE, Map.of(), Set.of(), Map.of()); }

    private void publish(UUID playerId, PlayerProjection projection, List<Transition> transitions,
                         List<com.apeyron.theatron.api.quest.QuestRuntime.ObjectiveTransition> objectiveTransitions) {
        ProjectionUpdate update = new ProjectionUpdate(playerId, projection, transitions, objectiveTransitions);
        subscribers.forEach(consumer -> consumer.accept(update));
    }

    com.apeyron.theatron.api.quest.QuestReadContract.Snapshot extensionState(UUID playerId, String key) {
        QuestDefinition quest = definitions.get(key);
        if (quest == null) throw new IllegalArgumentException("Unavailable Quest: " + key);
        DerivedState state;
        if (quest.externalDependencies().isEmpty()) state = deriveQuest(playerId, quest, false);
        else {
            state = resolvedExternalBaselines.contains(playerId) ? derivedStates.getOrDefault(playerId, Map.of()).get(key) : null;
            if (state == null) throw new IllegalStateException("External Quest state has no resolved snapshot");
        }
        DerivedState snapshot = state;
        return new com.apeyron.theatron.api.quest.QuestReadContract.Snapshot(state.status(), quest.objectives().stream().map(item -> {
            ObjectiveState value = snapshot.objectiveStates().get(item.key());
            return new com.apeyron.theatron.api.quest.QuestReadContract.Objective(item.key(), value.current(), value.target(),
                value.completed(), snapshot.visibleObjectives().contains(item.key()));
        }).toList());
    }

    private Map<String, DerivedState> derive(UUID playerId, boolean allowExternalReads) {
        Map<String, DerivedState> result = new java.util.HashMap<>();
        for (QuestDefinition quest : definitions.values()) result.put(quest.key(), deriveQuest(playerId, quest, allowExternalReads));
        return Map.copyOf(result);
    }

    private DerivedState deriveQuest(UUID playerId, QuestDefinition quest, boolean allowExternalReads) {
        Map<String, Boolean> completed = new java.util.HashMap<>();
        Map<String, ObjectiveState> objectiveStates = new java.util.HashMap<>();
        Set<String> visible = new java.util.HashSet<>();
        boolean unlocked = true;
        for (QuestDefinition.Objective item : quest.objectives()) {
            ObjectiveState calculated = objectiveState(playerId, item, allowExternalReads);
            boolean done = calculated.completed();
            boolean exposedCompleted = done && (!quest.sequentialObjectives() || unlocked);
            completed.put(item.key(), exposedCompleted);
            objectiveStates.put(item.key(), new ObjectiveState(calculated.current(), calculated.target(), exposedCompleted, calculated.numeric()));
            if ((!quest.sequentialObjectives() || unlocked) && visible(playerId, item, allowExternalReads)) visible.add(item.key());
            if (quest.sequentialObjectives() && !done) unlocked = false;
        }
        return new DerivedState(status(playerId, quest, allowExternalReads), Map.copyOf(completed), Set.copyOf(visible), Map.copyOf(objectiveStates));
    }

    private void updateTracking(UUID playerId, Map<String, DerivedState> previous, Map<String, DerivedState> current) {
        definitions.values().forEach(quest -> {
            DerivedState before = previous.getOrDefault(quest.key(), inactive());
            DerivedState after = current.get(quest.key());
            if (before.status() != Status.ACTIVE && after.status() == Status.ACTIVE) tracked.put(playerId, quest.key());
        });
        String selected = tracked.get(playerId);
        if (selected != null && current.getOrDefault(selected,
            inactive()).status() != Status.ACTIVE) tracked.remove(playerId);
    }

    private PlayerProjection build(UUID playerId, Map<String, DerivedState> states, boolean allowExternalReads) {
        Map<String, String> previousLines = displayLines.getOrDefault(playerId, Map.of());
        PlayerProjection previousProjection = projections.get(playerId);
        Map<String, String> linesByAlias = new java.util.HashMap<>();
        definitions.values().forEach(candidate -> {
            DerivedState state = states.get(candidate.key());
            if (state == null || state.status() == Status.INACTIVE) return;
            candidate.objectives().stream().filter(objective -> state.visibleObjectives().contains(objective.key())).forEach(objective ->
                linesByAlias.put(candidate.alias() + ":" + objective.alias(), objectiveFromState(playerId, candidate, objective, state, allowExternalReads).line()));
        });
        displayLines.put(playerId, Map.copyOf(linesByAlias));
        String selected = tracked.get(playerId);
        QuestDefinition quest = selected == null ? null : definitions.get(selected);
        if (quest == null || states.getOrDefault(quest.key(), inactive()).status() != Status.ACTIVE) quest = null;
        Optional<TrackedQuest> draft;
        if (quest == null) draft = Optional.empty();
        else {
        DerivedState state = states.get(quest.key());
        QuestDefinition shown = quest;
        List<ObjectiveLine> lines = quest.objectives().stream().filter(objective -> state.visibleObjectives().contains(objective.key()))
            .map(objective -> objectiveFromState(playerId, shown, objective, state, allowExternalReads)).toList();
            draft = Optional.of(new TrackedQuest(
                quest.key(), quest.alias(), render(playerId, quest.texts().title(), allowExternalReads, name -> null), state.status(),
                quest.objectives().isEmpty() ? quest.texts().completion().map(text -> render(playerId, text, allowExternalReads, name -> null)) : Optional.empty(),
                lines, 0, quest.sidebarFormat(),
                state.objectiveStates().values().stream().mapToDouble(objective -> objective.completed() ? 1
                    : objective.target() <= 0 ? 0 : Math.max(0, Math.min(1, (double) objective.current() / objective.target())))
                    .average().orElse(0)));
        }
        if (previousProjection != null && previousLines.equals(linesByAlias)
            && samePresentation(previousProjection.trackedQuest(), draft)) return previousProjection;
        long revision = revisions.incrementAndGet();
        Optional<TrackedQuest> published = draft.map(item -> new TrackedQuest(
            item.key(), item.alias(), item.title(), item.status(), item.completionDisplay(), item.objectives(), revision, item.sidebarFormat(), item.overallProgress()));
        return new PlayerProjection(published, revision);
    }

    private static boolean samePresentation(Optional<TrackedQuest> left, Optional<TrackedQuest> right) {
        if (left.isEmpty() || right.isEmpty()) return left.isEmpty() && right.isEmpty();
        TrackedQuest a = left.orElseThrow(); TrackedQuest b = right.orElseThrow();
        return a.key().equals(b.key()) && a.alias().equals(b.alias()) && a.title().equals(b.title())
            && a.status() == b.status() && a.completionDisplay().equals(b.completionDisplay())
            && a.objectives().equals(b.objectives()) && a.sidebarFormat().equals(b.sidebarFormat())
            && a.overallProgress() == b.overallProgress();
    }

    private Status status(UUID playerId, QuestDefinition quest, boolean allowExternalReads) {
        if (durableStory != null && durableStory.isCompleted(playerId, quest.key())) return Status.COMPLETED;
        if (evaluate(playerId, quest.completion(), allowExternalReads)) return Status.COMPLETED;
        if (evaluate(playerId, quest.activation(), allowExternalReads)) return Status.ACTIVE;
        return Status.INACTIVE;
    }

    private boolean visible(UUID playerId, QuestDefinition.Objective objective, boolean allowExternalReads) {
        return objective.visibleWhen() == null || evaluate(playerId, objective.visibleWhen(), allowExternalReads);
    }

    private ObjectiveLine objective(UUID playerId, QuestDefinition.Objective objective, boolean allowExternalReads) {
        ObjectiveState state = objectiveState(playerId, objective, allowExternalReads);
        return objectiveLine(objective, state.completed(), state.current(), state.target(), state.numeric());
    }

    private ObjectiveState objectiveState(UUID playerId, QuestDefinition.Objective objective, boolean allowExternalReads) {
        if (objective instanceof QuestDefinition.ConditionObjective condition) {
            boolean completed = evaluate(playerId, condition.completedWhen(), allowExternalReads);
            if (!condition.hasProgress()) return ObjectiveState.withoutCount(completed);
            return progressState(playerId, condition, completed, allowExternalReads);
        }
        if (objective instanceof QuestDefinition.KillObjective kill) {
            long current = ((StoryValues.IntegerValue) story.valueFor(playerId, kill.progressVariableKey()).orElseThrow().value()).value();
            return new ObjectiveState(current, kill.target(), current >= kill.target(), true);
        }
        String key = objective instanceof QuestDefinition.NpcObjective npc ? npc.completionVariableKey()
            : ((QuestDefinition.ReachLocationObjective) objective).completionVariableKey();
        boolean completed = ((StoryValues.BooleanValue) story.valueFor(playerId, key).orElseThrow().value()).value();
        return ObjectiveState.withoutCount(completed);
    }

    /**
     * Resolves a generic Objective's referenced progress. Completion is decided solely by
     * {@code completedWhen}, evaluated by the caller; this only derives the displayed count. A
     * missing or non-integer operand never fails the rebuild: the Objective shows no count and it is
     * reported once per Objective per {@link #activate} on the display-warning channel. A target
     * below 1 also shows no count, silently: it covers an unresolved External target (reads
     * disallowed, before the first refresh, or the provider failure default of {@code 0}, ADR-0083),
     * which must never read as a count, let alone a false 100% complete.
     */
    private ObjectiveState progressState(UUID playerId, QuestDefinition.ConditionObjective condition,
                                         boolean completed, boolean allowExternalReads) {
        QuestDefinition.Progress progress = condition.progress();
        Optional<Long> current = resolveProgressOperand(playerId, progress.current(), allowExternalReads);
        Optional<Long> target = resolveProgressOperand(playerId, progress.target(), allowExternalReads);
        if (current.isEmpty() || target.isEmpty()) {
            if (progressWarnings.add(condition.key())) {
                displayWarning.accept(
                    "L'Objective \"" + condition.key() + "\" ha un valore di progresso mancante o non intero; il conteggio non viene mostrato");
            }
            return ObjectiveState.withoutCount(completed);
        }
        if (target.get() < 1) return ObjectiveState.withoutCount(completed);
        return new ObjectiveState(Math.max(0, current.get()), target.get(), completed, true);
    }

    private Optional<Long> resolveProgressOperand(UUID playerId, StoryValues.Operand operand, boolean allowExternalReads) {
        try {
            StoryValues.Value value = switch (operand) {
                case StoryValues.LiteralOperand literal -> literal.value();
                case StoryValues.VariableOperand variable -> story.valueFor(playerId, variable.variableKey())
                    .map(StoryValues.ValueSnapshot::value).orElse(null);
                case StoryValues.ExternalOperand external -> allowExternalReads
                    ? story.externalValue(playerId, external.externalKey())
                    : new StoryValues.IntegerValue(0);
            };
            return value instanceof StoryValues.IntegerValue integer ? Optional.of(integer.value()) : Optional.empty();
        } catch (RuntimeException error) {
            return Optional.empty();
        }
    }

    private ObjectiveLine objectiveFromState(UUID playerId, QuestDefinition quest, QuestDefinition.Objective objective,
                                             DerivedState state, boolean allowExternalReads) {
        boolean completed = state.objectives().getOrDefault(objective.key(), false);
        long current;
        long target;
        boolean numeric;
        if (objective instanceof QuestDefinition.KillObjective kill) {
            current = ((StoryValues.IntegerValue) story.valueFor(playerId, kill.progressVariableKey()).orElseThrow().value()).value();
            target = kill.target();
            numeric = true;
        } else if (objective instanceof QuestDefinition.ConditionObjective condition && condition.hasProgress()) {
            ObjectiveState computed = state.objectiveStates().get(objective.key());
            current = computed.current();
            target = computed.target();
            numeric = computed.numeric();
        } else {
            current = completed ? 1 : 0;
            target = 1;
            numeric = false;
        }
        QuestDefinition.ObjectiveText text = quest.texts().objectives().get(objective.key());
        if (text == null) return objectiveLine(objective, completed, current, target, numeric);
        // ADR-0137: a line that prints a Story value renders its compiled segments for this viewer.
        long displayedCurrent = Math.max(0, Math.min(current, target));
        boolean automaticProgress = numeric && !text.counted().hasContext("value") && !text.counted().hasContext("target");
        String line = numeric
            ? render(playerId, text.counted(), allowExternalReads, name -> "value".equals(name) ? Long.toString(displayedCurrent) : Long.toString(target))
            : render(playerId, text.withoutCount(), allowExternalReads, name -> null);
        return new ObjectiveLine(objective.key(), line, completed, displayedCurrent, target, automaticProgress);
    }

    /**
     * One viewer's rendering of a compiled text. External Values are read only where the External
     * cadence allows it (the server thread, within its budget); in between, the viewer keeps the last
     * text it saw, or the `0` default before the first read (ADR-0083).
     */
    private String render(UUID playerId, StoryText text, boolean allowExternalReads, java.util.function.Function<String, String> context) {
        if (!text.readsStory()) return text.render(story, playerId, (viewer, key) -> "0", context);
        return text.render(story, playerId, (viewer, key) -> {
            var seen = externalTexts.computeIfAbsent(playerId, ignored -> new ConcurrentHashMap<>());
            if (!allowExternalReads) return seen.getOrDefault(key, "0");
            String value = StoryText.externalText(story, viewer, key);
            seen.put(key, value);
            return value;
        }, context);
    }

    /**
     * {@code numeric} is true only when the Objective has a real count (a Kill Objective, or a resolved
     * generic Progress). Otherwise no number reaches the player: {@code {value}}/{@code {target}} are
     * removed from the text and no automatic suffix is added (ADR-0135).
     */
    private static ObjectiveLine objectiveLine(
        QuestDefinition.Objective objective, boolean completed, long current, long target, boolean numeric
    ) {
        long displayedCurrent = Math.max(0, Math.min(current, target));
        boolean automaticProgress = numeric
            && !objective.display().contains("{value}") && !objective.display().contains("{target}");
        String text = numeric
            ? objective.display().replace("{value}", Long.toString(displayedCurrent)).replace("{target}", Long.toString(target))
            : withoutCount(objective);
        return new ObjectiveLine(objective.key(), text, completed, displayedCurrent, target, automaticProgress);
    }

    private static final java.util.regex.Pattern COUNT_EXPRESSION = java.util.regex.Pattern.compile(
        "[(\\[]?\\s*\\{value}\\s*(?:/|di|of)?\\s*\\{target}\\s*[)\\]]?|\\{(?:value|target)}");
    private static final java.util.regex.Pattern EDGE_SEPARATORS = java.util.regex.Pattern.compile("^[\\s·:/–—-]+|[\\s·:/–—-]+$");

    /** The display text with its count removed: "Raccogli terra ({value}/{target})" becomes "Raccogli terra". */
    static String withoutCount(QuestDefinition.Objective objective) {
        return withoutCount(objective.display(), objective.name());
    }

    private static String withoutCount(String display, String name) {
        String text = COUNT_EXPRESSION.matcher(display).replaceAll(" ").replaceAll("\\s{2,}", " ");
        text = EDGE_SEPARATORS.matcher(text).replaceAll("");
        return text.isEmpty() ? name : text;
    }

    /**
     * The same count removal on a compiled line, done once at activation: each Story segment stands
     * in the text as one noncharacter marker, so the count expression around {value}/{target} is cut
     * exactly as for authored text and the Story segments come back in place.
     */
    static StoryText withoutCount(StoryText counted, String name) {
        StringBuilder text = new StringBuilder();
        List<StoryText.Segment> stories = new ArrayList<>();
        for (StoryText.Segment segment : counted.segments()) {
            switch (segment) {
                case StoryText.Literal literal -> text.append(literal.text());
                case StoryText.ContextRef context -> text.append('{').append(context.name()).append('}');
                default -> { text.append((char) (MARKER + stories.size())); stories.add(segment); }
            }
        }
        String stripped = withoutCount(text.toString(), name);
        List<StoryText.Segment> segments = new ArrayList<>();
        StringBuilder literal = new StringBuilder();
        for (char character : stripped.toCharArray()) {
            if (character >= MARKER && character < MARKER + stories.size()) {
                if (!literal.isEmpty()) { segments.add(new StoryText.Literal(literal.toString())); literal.setLength(0); }
                segments.add(stories.get(character - MARKER));
            } else literal.append(character);
        }
        if (!literal.isEmpty()) segments.add(new StoryText.Literal(literal.toString()));
        return new StoryText(segments);
    }
    /** U+FDD0…U+FDEF are Unicode noncharacters: never in authored text, and 32 fit every reference. */
    private static final char MARKER = '\uFDD0';

    private boolean evaluate(UUID playerId, com.google.gson.JsonObject condition, boolean allowExternalReads) {
        return allowExternalReads ? QuestConditionEvaluator.evaluate(story, playerId, condition)
            : QuestConditionEvaluator.evaluateWithoutExternalReads(story, playerId, condition);
    }

    private <T extends QuestDefinition.Objective, K> Map<K, List<ObjectiveRef<T>>> index(
        Class<T> type, java.util.function.Function<T, K> key
    ) {
        Map<K, List<ObjectiveRef<T>>> mutable = new java.util.HashMap<>();
        for (QuestDefinition quest : definitions.values()) for (QuestDefinition.Objective objective : quest.objectives()) {
            if (quest.externallyDrivenObjectives().contains(objective.key())) continue;
            if (!type.isInstance(objective)) continue;
            T cast = type.cast(objective);
            mutable.computeIfAbsent(key.apply(cast), ignored -> new ArrayList<>()).add(new ObjectiveRef<>(quest, cast));
        }
        return mutable.entrySet().stream().collect(java.util.stream.Collectors.toUnmodifiableMap(
            Map.Entry::getKey, entry -> List.copyOf(entry.getValue())));
    }

    private record ObjectiveRef<T extends QuestDefinition.Objective>(QuestDefinition quest, T objective) {}
    private record KillKey(UUID playerId, String variableKey) {}
    private static final class KillQueue {
        private final ArrayDeque<String> causationIds = new ArrayDeque<>();
        private boolean running;
    }
    private record ObjectiveState(long current, long target, boolean completed, boolean numeric) {
        /** A completion flag without a count: 0/1 or 1/1 for progress fractions, never shown as numbers. */
        static ObjectiveState withoutCount(boolean completed) { return new ObjectiveState(completed ? 1 : 0, 1, completed, false); }
    }
    private record DerivedState(Status status, Map<String, Boolean> objectives, Set<String> visibleObjectives,
                                Map<String, ObjectiveState> objectiveStates) {}
}
