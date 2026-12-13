package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.story.StoryValues;
import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.quest.QuestCompletionDispatcher;
import com.apeyron.theatron.api.story.StoryState;
import com.apeyron.theatron.api.story.ExternalValueResolver;

import java.nio.file.Path;
import java.math.BigDecimal;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

final class StoryStateRuntime implements StoryState {
    private final StoryStateDatabase database;
    private final SerializedStoryWriter writer;
    private final AtomicReference<Snapshot> snapshot = new AtomicReference<>(Snapshot.empty());
    private final CopyOnWriteArrayList<Subscription> subscriptions = new CopyOnWriteArrayList<>();
    private volatile ExternalValueResolver externalValues;
    private volatile TransitionPlanner transitionPlanner = (mutation, change) -> java.util.List.of();
    private volatile Consumer<ClaimedTransitionEvent> transitionConsumer = ignored -> {};
    private volatile Consumer<QuestCompletionDispatcher.CommittedCompletion> completionConsumer = ignored -> {};
    private volatile Consumer<ResetEvent> resetConsumer = ignored -> {};
    private static final int RESET_MARK_LIMIT = 128;
    private static final int SQLITE_BUSY = 5, SQLITE_LOCKED = 6, SQLITE_CORRUPT = 11, SQLITE_NOTADB = 26;
    /** Bumped under the runtime monitor after each committed reset; activations prepared earlier replay the marks. */
    private volatile long resetEpoch;
    private final java.util.ArrayDeque<ResetMark> resetMarks = new java.util.ArrayDeque<>();
    private volatile boolean mutationsEnabled = true;

    StoryStateRuntime(Path databaseFile, AsyncExecutor executor, BooleanSupplier primaryThread) {
        this.database = new StoryStateDatabase(databaseFile, primaryThread);
        this.writer = new SerializedStoryWriter(executor);
    }

    PreparedActivation prepareActivation(String namespace, Map<String, StoryVariableDefinition> definitions)
        throws Exception {
        long epoch = resetEpoch;
        if (namespace == null) return new PreparedActivation(Snapshot.empty(), Set.of(), epoch);
        Snapshot active = snapshot.get();
        String desiredHash = semanticHash(definitions);
        Set<String> resetKeys = namespace.equals(active.namespace())
            && !desiredHash.equals(semanticHash(active.definitions()))
            ? definitions.values().stream()
                .filter(definition -> definition.evolutionPolicy() == StoryVariableDefinition.EvolutionPolicy.RESET
                    && !definition.equals(active.definitions().get(definition.key())))
                .map(StoryVariableDefinition::key).collect(java.util.stream.Collectors.toUnmodifiableSet())
            : Set.of();
        try {
            database.verifyIntegrity();
        } catch (Exception error) {
            mutationsEnabled = false;
            throw error;
        }
        try {
            database.evolve(namespace, desiredHash, definitions, resetKeys);
        } catch (IllegalArgumentException incompatibleCandidate) {
            throw incompatibleCandidate;
        } catch (Exception error) {
            mutationsEnabled = false;
            throw error;
        }
        Map<ValueKey, StoredValue> loaded;
        Map<CompletionKey, StoryStateDatabase.CompletionRecord> completions;
        try {
            loaded = database.load(namespace);
            completions = database.loadCompletions(namespace);
        } catch (Exception error) {
            mutationsEnabled = false;
            throw error;
        }
        ConcurrentHashMap<ValueKey, StoredValue> accepted = new ConcurrentHashMap<>();
        loaded.forEach((key, stored) -> {
            StoryVariableDefinition definition = definitions.get(key.variableKey());
            if (definition != null && definition.type() == stored.value().type()) accepted.put(key, stored);
        });
        return new PreparedActivation(new Snapshot(namespace, Map.copyOf(definitions), accepted,
            new ConcurrentHashMap<>(completions)), resetKeys, epoch);
    }

    synchronized PreparedActivation currentActivation() {
        return new PreparedActivation(snapshot.get(), Set.of(), resetEpoch);
    }

    void rollbackPersistence(PreparedActivation previous, PreparedActivation candidate) throws Exception {
        Snapshot snapshot = previous.snapshot();
        rollbackActivation(snapshot.namespace(), snapshot.definitions(), candidate.resetKeys());
    }

    synchronized void activate(PreparedActivation activation) {
        Snapshot current = snapshot.get();
        Snapshot desired = activation.snapshot();
        dropResetsSince(activation.resetEpoch(), desired);
        if (desired.namespace() != null && desired.namespace().equals(current.namespace())) {
            current.values().forEach((key, stored) -> desired.values().compute(key, (ignored, loaded) ->
                desired.definitions().containsKey(key.variableKey()) && !activation.resetKeys().contains(key.variableKey())
                    && (loaded == null || stored.revision() > loaded.revision()) ? stored : loaded));
            current.completions().forEach(desired.completions()::putIfAbsent);
        }
        snapshot.set(desired);
        mutationsEnabled = desired.namespace() != null;
    }

    PreparedActivation rollbackActivation(String namespace, Map<String, StoryVariableDefinition> definitions)
        throws Exception {
        return rollbackActivation(namespace, definitions, Set.of());
    }

    private PreparedActivation rollbackActivation(String namespace, Map<String, StoryVariableDefinition> definitions,
                                                  Set<String> candidateResetKeys) throws Exception {
        long epoch = resetEpoch;
        if (namespace == null) return new PreparedActivation(Snapshot.empty(), Set.of(), epoch);
        try {
            database.verifyIntegrity();
            database.rollbackEvolution(namespace, semanticHash(definitions), definitions, candidateResetKeys);
        } catch (Exception error) {
            mutationsEnabled = false;
            throw error;
        }
        try {
            Map<ValueKey, StoredValue> loaded = database.load(namespace);
            ConcurrentHashMap<ValueKey, StoredValue> accepted = new ConcurrentHashMap<>();
            loaded.forEach((key, stored) -> {
                StoryVariableDefinition definition = definitions.get(key.variableKey());
                if (definition != null && definition.type() == stored.value().type()) accepted.put(key, stored);
            });
            Map<CompletionKey, StoryStateDatabase.CompletionRecord> completions = database.loadCompletions(namespace);
            return new PreparedActivation(new Snapshot(namespace, Map.copyOf(definitions), accepted,
                new ConcurrentHashMap<>(completions)), Set.of(), epoch);
        } catch (Exception error) {
            mutationsEnabled = false;
            throw error;
        }
    }

    @Override
    public Optional<ValueSnapshot> valueFor(UUID playerId, String variableKey) {
        Snapshot current = snapshot.get();
        StoryVariableDefinition definition = current.definitions().get(variableKey);
        if (definition == null) return Optional.empty();
        if (definition.scope() == Scope.PLAYER && playerId == null) return Optional.empty();
        StoredValue stored = current.values().get(new ValueKey(variableKey, subject(definition, playerId)));
        return Optional.of(stored == null
            ? new ValueSnapshot(definition.initialValue(), 0)
            : new ValueSnapshot(stored.value(), stored.revision()));
    }

    void externalValues(ExternalValueResolver resolver) { this.externalValues = resolver; }
    String activeNamespace() { return snapshot.get().namespace(); }
    boolean isCompleted(UUID playerId, String questKey) {
        return snapshot.get().completions().containsKey(new CompletionKey(playerId, questKey));
    }
    java.util.Optional<QuestCompletionDispatcher.CommittedCompletion> completion(UUID playerId, String questKey) {
        return java.util.Optional.ofNullable(snapshot.get().completions().get(new CompletionKey(playerId, questKey)))
            .map(StoryStateDatabase.CompletionRecord::completion);
    }
    java.util.List<QuestCompletionDispatcher.CommittedCompletion> completionSnapshot() {
        return snapshot.get().completions().values().stream()
            .map(StoryStateDatabase.CompletionRecord::completion).toList();
    }
    @Override public Optional<ValueType> externalValueType(String externalKey) {
        ExternalValueResolver resolver = externalValues;
        return resolver == null ? Optional.empty() : resolver.typeOf(externalKey);
    }
    @Override public Value externalValue(UUID playerId, String externalKey) {
        ExternalValueResolver resolver = externalValues;
        if (resolver == null) throw new IllegalStateException("External Value provider is unavailable");
        ExternalValueResolver.Result result = resolver.resolve(playerId, externalKey);
        if (!result.available()) return switch (resolver.typeOf(externalKey).orElseThrow()) {
            case BOOLEAN -> new BooleanValue(false);
            case INTEGER -> new IntegerValue(0);
            case DECIMAL -> new DecimalValue("0");
            case ENUM -> throw new IllegalStateException("External enum values are unsupported");
        };
        return result.value();
    }

    @Override
    public boolean evaluate(UUID playerId, Condition condition) {
        return switch (condition) {
            case ComparisonCondition comparison -> compare(
                operand(playerId, comparison.left()), operand(playerId, comparison.right()), comparison.comparison());
            case AndCondition and -> and.conditions().stream().allMatch(item -> evaluate(playerId, item));
            case OrCondition or -> or.conditions().stream().anyMatch(item -> evaluate(playerId, item));
            case NotCondition not -> !evaluate(playerId, not.condition());
        };
    }

    @Override
    public CompletionStage<MutationResult> mutate(Mutation mutation) {
        if (!mutationsEnabled) {
            return CompletableFuture.failedFuture(new IllegalStateException(
                "Story State mutations are disabled until recovery and successful activation"));
        }
        if (mutation.causationId().isBlank()) {
            return CompletableFuture.failedFuture(new IllegalArgumentException("Story mutation causation id is required"));
        }
        Snapshot accepted = snapshot.get();
        StoryVariableDefinition target = accepted.definitions().get(mutation.variableKey());
        if (target == null || accepted.namespace() == null) {
            return CompletableFuture.failedFuture(new IllegalArgumentException("Unknown Variable: " + mutation.variableKey()));
        }
        try {
            validateMutationShape(accepted, target, mutation);
        } catch (IllegalArgumentException error) {
            return CompletableFuture.failedFuture(error);
        }
        return latchStorageFailure(writer.submit(() -> committed(accepted.namespace(), mutation, database.mutate(
                accepted.namespace(), accepted.definitions(), mutation, java.util.List.of(),
                change -> transitionPlanner.plan(mutation, change)))))
            .thenApply(result -> new MutationResult(result.changed(), result.replayed(), result.revision()));
    }

    @Override
    public Registration subscribe(Set<String> variableKeys, Consumer<CommittedChange> consumer) {
        if (variableKeys == null || variableKeys.isEmpty()) throw new IllegalArgumentException("At least one Variable dependency is required");
        Subscription subscription = new Subscription(Set.copyOf(variableKeys), java.util.Objects.requireNonNull(consumer));
        subscriptions.add(subscription);
        return () -> subscriptions.remove(subscription);
    }

    void close() { writer.close(); }

    CompletionStage<StoryStateDatabase.TransitionClaim> claimTransition(UUID playerId, String transitionKey) {
        return claimTransition(playerId, transitionKey, StoryStateDatabase.DeliveryPolicy.OPERATOR_RECONCILABLE);
    }

    CompletionStage<StoryStateDatabase.TransitionClaim> claimTransition(
        UUID playerId, String transitionKey, StoryStateDatabase.DeliveryPolicy policy
    ) {
        if (!mutationsEnabled) return CompletableFuture.failedFuture(new IllegalStateException(
            "Story State mutations are disabled until recovery and successful activation"));
        Snapshot accepted = snapshot.get();
        if (accepted.namespace() == null) return CompletableFuture.failedFuture(new IllegalStateException("Story namespace is unavailable"));
        return latchStorageFailure(writer.submit(() ->
            database.claimTransition(accepted.namespace(), playerId, transitionKey, policy)));
    }

    CompletionStage<MutationTransitionResult> mutateAndClaim(
        Mutation mutation, java.util.List<StoryStateDatabase.ThresholdTransition> transitions
    ) {
        if (!mutationsEnabled) return CompletableFuture.failedFuture(new IllegalStateException(
            "Story State mutations are disabled until recovery and successful activation"));
        Snapshot accepted = snapshot.get();
        StoryVariableDefinition target = accepted.definitions().get(mutation.variableKey());
        if (target == null || accepted.namespace() == null) {
            return CompletableFuture.failedFuture(new IllegalArgumentException("Unknown Variable: " + mutation.variableKey()));
        }
        try { validateMutationShape(accepted, target, mutation); }
        catch (IllegalArgumentException error) { return CompletableFuture.failedFuture(error); }
        return latchStorageFailure(writer.submit(() -> committed(accepted.namespace(), mutation, database.mutate(
                accepted.namespace(), accepted.definitions(), mutation, transitions,
                change -> transitionPlanner.plan(mutation, change)))))
            .thenApply(result -> {
                return new MutationTransitionResult(
                    new MutationResult(result.changed(), result.replayed(), result.revision()), result.claimedTransitions());
            });
    }

    CompletionStage<Void> completeTransition(String receiptId, boolean applied, String detail) {
        return latchStorageFailure(writer.submit(() -> {
            database.completeTransition(receiptId, applied, detail);
            return (Void) null;
        }));
    }

    CompletionStage<Boolean> markRewardDelivering(String receiptId) {
        return latchStorageFailure(writer.submit(() -> database.markRewardDelivering(receiptId)));
    }

    CompletionStage<Void> reauthorizeReward(String receiptId) {
        return latchStorageFailure(writer.submit(() -> {
            database.reauthorizeReward(receiptId);
            return (Void) null;
        }));
    }

    CompletionStage<Void> completeReward(String receiptId, boolean applied, String detail) {
        return latchStorageFailure(writer.submit(() -> {
            database.completeReward(receiptId, applied, detail);
            return (Void) null;
        }));
    }

    CompletionStage<java.util.List<StoryStateDatabase.AuthorizedReward>> authorizedRewards(UUID playerId, int limit) {
        Snapshot accepted = snapshot.get();
        if (accepted.namespace() == null) return CompletableFuture.completedFuture(java.util.List.of());
        return latchStorageFailure(writer.submit(() -> database.authorizedRewards(
            accepted.namespace(), playerId, limit)));
    }

    CompletionStage<Void> failAuthorizedReward(String receiptId, String detail) {
        return latchStorageFailure(writer.submit(() -> {
            database.failAuthorizedReward(receiptId, detail);
            return (Void) null;
        }));
    }

    CompletionStage<StoryStateDatabase.CompletionReward> requestCompletionReward(
        QuestCompletionDispatcher.CommittedCompletion completion, String rewardKey
    ) {
        Snapshot accepted = snapshot.get();
        if (accepted.namespace() == null) return CompletableFuture.completedFuture(null);
        return latchStorageFailure(writer.submit(() -> database.completionReward(
            accepted.namespace(), completion.occurrence().playerId(),
            completion.occurrence().occurrenceId(), rewardKey)));
    }

    CompletionStage<Boolean> recordedQuestMutation(QuestCompletionDispatcher.CommittedCompletion completion, String causationId) {
        if (!completion(completion.occurrence().playerId(), completion.occurrence().questKey()).filter(completion::equals).isPresent())
            return CompletableFuture.failedFuture(new IllegalArgumentException("Quest completion is not committed in this Story"));
        return writer.submit(() -> database.recordedQuestMutation(completion.occurrence().storyNamespace(), causationId));
    }

    CompletionStage<Map<String, com.apeyron.theatron.extensions.sdk.runtime.EntryValue>> completionContext(
        QuestCompletionDispatcher.CommittedCompletion completion, String graphHash,
        Map<String, com.apeyron.theatron.extensions.sdk.runtime.EntryValue> proposed) {
        completion.requireCompatible();
        if (!mutationsEnabled || !completion.occurrence().storyNamespace().equals(snapshot.get().namespace()))
            return CompletableFuture.completedFuture(null);
        // A null proposal reads the saved context without creating one (module action recovery).
        String encoded = proposed == null ? null : com.apeyron.theatron.api.flow.InvocationOutcomeCodec.encode(new com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome.Completed("out", proposed), Map.of());
        return latchStorageFailure(writer.submit(() -> {
            String saved = database.completionContext(completion, graphHash, encoded);
            return saved == null ? null : com.apeyron.theatron.api.flow.InvocationOutcomeCodec.decode(saved).getOutcome().getValues();
        }));
    }

    com.apeyron.theatron.extensions.sdk.host.InvocationJournal completionJournal(
        QuestCompletionDispatcher.CommittedCompletion completion, String graphHash, java.util.Set<String> retryableActions) {
        completion.requireCompatible();
        if (!completion(completion.occurrence().playerId(), completion.occurrence().questKey()).filter(completion::equals).isPresent())
            throw new IllegalArgumentException("Quest completion is not committed in this Story");
        return new com.apeyron.theatron.extensions.sdk.host.InvocationJournal() {
            @Override public CompletionStage<Admission> begin(String stepId, String nodeId) {
                if (!mutationsEnabled || !completion.occurrence().storyNamespace().equals(snapshot.get().namespace()))
                    return CompletableFuture.completedFuture(Admission.Refuse.INSTANCE);
                return latchStorageFailure(writer.submit(() -> database.beginCompletionStep(completion, graphHash, stepId, nodeId, retryableActions.contains(nodeId))));
            }
            @Override public CompletionStage<Boolean> complete(String stepId,
                com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome.Completed outcome,
                Map<String, com.apeyron.theatron.extensions.sdk.runtime.EntryValue> inputs) {
                String encoded = com.apeyron.theatron.api.flow.InvocationOutcomeCodec.encode(outcome, inputs);
                return latchStorageFailure(writer.submit(() -> database.completeCompletionStep(
                    completion.occurrence().occurrenceId(), graphHash, stepId, encoded)));
            }
        };
    }

    CompletionStage<Integer> quarantineCount() {
        Snapshot accepted = snapshot.get();
        if (accepted.namespace() == null) return CompletableFuture.completedFuture(0);
        return writer.submit(() -> database.quarantineCount(accepted.namespace()));
    }

    CompletionStage<StoryStateDatabase.RewardDiagnostics> rewardDiagnostics() {
        Snapshot accepted = snapshot.get();
        if (accepted.namespace() == null) {
            return CompletableFuture.completedFuture(
                new StoryStateDatabase.RewardDiagnostics(0, 0, 0, 0, java.util.List.of()));
        }
        return writer.submit(() -> database.rewardDiagnostics(accepted.namespace()));
    }

    CompletionStage<java.util.Optional<StoryStateDatabase.RewardReceiptDetail>> rewardReceipt(String receiptId) {
        Snapshot accepted = snapshot.get();
        if (accepted.namespace() == null) return CompletableFuture.completedFuture(java.util.Optional.empty());
        return writer.submit(() -> database.rewardReceipt(accepted.namespace(), receiptId));
    }

    CompletionStage<QuarantineExport> exportQuarantine(Path destination) {
        Snapshot accepted = snapshot.get();
        if (accepted.namespace() == null) {
            return CompletableFuture.failedFuture(new IllegalStateException("Story namespace is unavailable"));
        }
        return writer.submit(() -> new QuarantineExport(destination.toAbsolutePath().normalize(),
            database.exportQuarantine(accepted.namespace(), destination)));
    }

    CompletionStage<Integer> purgeQuarantine(String confirmedNamespace) {
        Snapshot accepted = snapshot.get();
        if (accepted.namespace() == null || !accepted.namespace().equals(confirmedNamespace)) {
            return CompletableFuture.failedFuture(new IllegalArgumentException(
                "Exact active Story namespace confirmation is required"));
        }
        return writer.submit(() -> database.purgeQuarantine(accepted.namespace()));
    }

    /**
     * Resets live Story State of the active namespace (ADR-0132) on the serialized writer, strictly
     * ordered with every mutation. {@code variableKey == null} resets every Variable and clears Quest
     * completions. Never touches the database on the calling thread.
     */
    CompletionStage<StoryStateDatabase.ResetResult> reset(String resetId, String variableKey) {
        if (resetId == null || resetId.isBlank()) {
            return CompletableFuture.failedFuture(new IllegalArgumentException("Story State reset id is required"));
        }
        // The active namespace is read on the writer, and the snapshot is updated there too, so a
        // reset is published in the same order it commits relative to every mutation.
        return writer.submit(() -> {
            Snapshot accepted = snapshot.get();
            if (accepted.namespace() != null && !mutationsEnabled) {
                return StoryStateDatabase.ResetResult.refused(StoryStateDatabase.ResetError.STORY_STATE_UNAVAILABLE);
            }
            StoryStateDatabase.ResetResult result;
            try {
                result = database.reset(accepted.namespace(), variableKey, resetId);
            } catch (java.sql.SQLException error) {
                // The transaction rolled back and memory was not touched, so a failed reset leaves
                // mutations consistent: only genuine file corruption latches writes off, as it would
                // on the next mutation anyway. BUSY/LOCKED is a transient refusal, not an outage.
                int primary = error.getErrorCode() & 0xFF;
                if (primary == SQLITE_CORRUPT || primary == SQLITE_NOTADB) {
                    mutationsEnabled = false;
                    return StoryStateDatabase.ResetResult.refused(StoryStateDatabase.ResetError.FAILED);
                }
                return StoryStateDatabase.ResetResult.refused(primary == SQLITE_BUSY || primary == SQLITE_LOCKED
                    ? StoryStateDatabase.ResetError.STORY_STATE_UNAVAILABLE : StoryStateDatabase.ResetError.FAILED);
            } catch (Exception error) {
                return StoryStateDatabase.ResetResult.refused(StoryStateDatabase.ResetError.FAILED);
            }
            if (result.outcome() != null && !result.replayed()) publishReset(result.outcome());
            return result;
        }).exceptionally(error -> StoryStateDatabase.ResetResult.refused(
            StoryStateDatabase.ResetError.STORY_STATE_UNAVAILABLE));
    }

    void resets(Consumer<ResetEvent> consumer) {
        this.resetConsumer = java.util.Objects.requireNonNull(consumer);
    }

    void transitions(TransitionPlanner planner, Consumer<ClaimedTransitionEvent> consumer) {
        this.transitionPlanner = java.util.Objects.requireNonNull(planner);
        this.transitionConsumer = java.util.Objects.requireNonNull(consumer);
    }

    void completions(Consumer<QuestCompletionDispatcher.CommittedCompletion> consumer) {
        this.completionConsumer = java.util.Objects.requireNonNull(consumer);
    }

    private <T> CompletionStage<T> latchStorageFailure(CompletionStage<T> operation) {
        return operation.whenComplete((ignored, error) -> {
            Throwable cause = error;
            while (cause != null && (cause instanceof java.util.concurrent.CompletionException
                || cause instanceof java.util.concurrent.ExecutionException)) cause = cause.getCause();
            if (cause instanceof java.sql.SQLException) mutationsEnabled = false;
        });
    }

    private void publishTransitions(UUID playerId, java.util.List<StoryStateDatabase.ClaimedTransition> transitions) {
        transitions.forEach(claim -> transitionConsumer.accept(new ClaimedTransitionEvent(
            playerId, claim.triggerKey(), claim.receiptId(), claim.deliveryPolicy(),
            claim.questKey(), claim.rewardKey())));
    }

    private static void validateMutationShape(Snapshot snapshot, StoryVariableDefinition target, Mutation mutation) {
        if (target.scope() == Scope.PLAYER && mutation.playerId() == null) throw new IllegalArgumentException("Player Variable mutation requires player attribution");
        if (mutation.operand() == null) {
            throw new IllegalArgumentException(mutation.operation() + " requires an operand");
        }
        if (mutation.operand().type() != target.type()) {
            throw new IllegalArgumentException("Mutation operand type does not match Variable");
        }
        if (mutation.operation() == MutationOperation.ADD
            && target.type() != ValueType.INTEGER && target.type() != ValueType.DECIMAL) {
            throw new IllegalArgumentException(mutation.operation() + " requires a numeric Variable");
        }
        target.normalizeAndValidate(mutation.operation() == MutationOperation.SET
            ? mutation.operand() : target.initialValue());
    }

    private synchronized void publishCommitted(String namespace, Mutation mutation, StoryStateDatabase.WriteResult result) {
        Snapshot current = snapshot.get();
        if (!namespace.equals(current.namespace()) || !current.definitions().containsKey(mutation.variableKey())) return;
        result.completions().forEach(completion -> {
            QuestCompletionDispatcher.CompletionOccurrence occurrence = completion.completion().occurrence();
            current.completions().putIfAbsent(
                new CompletionKey(occurrence.playerId(), occurrence.questKey()), completion);
        });
        ValueKey key = new ValueKey(mutation.variableKey(), result.subject());
        StoryVariableDefinition definition = current.definitions().get(mutation.variableKey());
        StoredValue previousStored = current.values().get(key);
        StoryValues.Value previousValue = previousStored == null ? definition.initialValue() : previousStored.value();
        if (!result.changed() && result.revision() == 0) current.values().remove(key);
        else current.values().put(key, new StoredValue(result.value(), result.revision()));
        if (!result.changed() || result.replayed()) return;
        UUID playerId = definition.scope() == Scope.PLAYER ? mutation.playerId() : null;
        CommittedChange change = new CommittedChange(playerId, mutation.variableKey(), result.value(), result.revision(), previousValue);
        subscriptions.forEach(subscription -> {
            if (subscription.variableKeys().contains("*") || subscription.variableKeys().contains(change.variableKey())) {
                subscription.consumer().accept(change);
            }
        });
    }

    private synchronized void publishReset(StoryStateDatabase.ResetOutcome outcome) {
        resetMarks.addLast(new ResetMark(resetEpoch + 1, outcome.storyNamespace(), outcome.variableKey()));
        while (resetMarks.size() > RESET_MARK_LIMIT) resetMarks.removeFirst();
        resetEpoch++;
        Snapshot current = snapshot.get();
        if (!outcome.storyNamespace().equals(current.namespace())) return;
        String resetKey = outcome.variableKey();
        java.util.List<CommittedChange> changes = new java.util.ArrayList<>();
        for (Map.Entry<ValueKey, StoredValue> entry : current.values().entrySet()) {
            ValueKey key = entry.getKey();
            if (resetKey != null && !resetKey.equals(key.variableKey())) continue;
            if (!current.values().remove(key, entry.getValue())) continue;
            StoryVariableDefinition definition = current.definitions().get(key.variableKey());
            if (definition == null || entry.getValue().value().equals(definition.initialValue())) continue;
            UUID playerId;
            try {
                playerId = definition.scope() == Scope.PLAYER ? UUID.fromString(key.subject()) : null;
            } catch (IllegalArgumentException malformedSubject) {
                continue;
            }
            changes.add(new CommittedChange(playerId, key.variableKey(), definition.initialValue(), 0,
                entry.getValue().value()));
        }
        java.util.List<QuestCompletionDispatcher.CommittedCompletion> clearedCompletions = java.util.List.of();
        if (resetKey == null) {
            clearedCompletions = current.completions().values().stream()
                .map(StoryStateDatabase.CompletionRecord::completion).toList();
            current.completions().clear();
        }
        // Completions are gone before subscribers refresh, so a Quest projection never reads a stale latch.
        // The reset is committed: a failing observer must not turn it into a reported failure.
        try { resetConsumer.accept(new ResetEvent(outcome, clearedCompletions)); }
        catch (RuntimeException ignored) { }
        changes.forEach(change -> subscriptions.forEach(subscription -> {
            if (subscription.variableKeys().contains("*") || subscription.variableKeys().contains(change.variableKey())) {
                try { subscription.consumer().accept(change); }
                catch (RuntimeException ignored) { }
            }
        }));
    }

    /**
     * An activation loads SQLite off the writer. A reset that committed after that read must not be
     * undone by publishing the stale rows: drop what those resets removed before merging the live
     * snapshot, which already holds every write made after them.
     */
    private void dropResetsSince(long preparedEpoch, Snapshot desired) {
        if (desired.namespace() == null || preparedEpoch == resetEpoch) return;
        boolean overflowed = resetMarks.isEmpty() || resetMarks.peekFirst().epoch() > preparedEpoch + 1;
        for (ResetMark mark : resetMarks) {
            if (mark.epoch() <= preparedEpoch || !desired.namespace().equals(mark.namespace())) continue;
            if (mark.variableKey() == null) {
                desired.values().clear();
                desired.completions().clear();
            } else {
                desired.values().keySet().removeIf(key -> key.variableKey().equals(mark.variableKey()));
            }
        }
        // More resets than the bounded log remembers: the live snapshot of the same namespace is
        // authoritative for everything after them, so publish only what it holds.
        if (overflowed && desired.namespace().equals(snapshot.get().namespace())) {
            desired.values().clear();
            desired.completions().clear();
        }
    }

    /** Runs on the writer right after commit, so publication order equals commit order. */
    private StoryStateDatabase.WriteResult committed(String namespace, Mutation mutation, StoryStateDatabase.WriteResult result) {
        publishCommitted(namespace, mutation, result);
        publishCompletions(result.completions());
        publishTransitions(mutation.playerId(), result.claimedTransitions());
        return result;
    }

    private void publishCompletions(java.util.List<StoryStateDatabase.CompletionRecord> completions) {
        completions.forEach(record -> completionConsumer.accept(record.completion()));
    }

    private static String subject(StoryVariableDefinition definition, UUID playerId) {
        return definition.scope() == Scope.SERVER ? "server" : playerId.toString();
    }

    private static String semanticHash(Map<String, StoryVariableDefinition> definitions) {
        String canonical = definitions.values().stream().sorted(java.util.Comparator.comparing(StoryVariableDefinition::key))
            .map(StoryStateRuntime::definitionCanonical)
            .collect(java.util.stream.Collectors.joining("\n"));
        return sha256(canonical);
    }

    static String definitionHash(StoryVariableDefinition definition) {
        return sha256(definitionCanonical(definition));
    }

    private static String definitionCanonical(StoryVariableDefinition definition) {
        return definition.key() + "|" + definition.type() + "|" + definition.scope() + "|"
            + definition.initialValue() + "|" + definition.integerMin() + "|" + definition.integerMax() + "|"
            + definition.decimalMin() + "|" + definition.decimalMax() + "|" + definition.decimalScale() + "|"
            + definition.enumValues().stream().sorted().toList();
    }

    private static String sha256(String canonical) {
        try {
            byte[] digest = java.security.MessageDigest.getInstance("SHA-256")
                .digest(canonical.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            return java.util.HexFormat.of().formatHex(digest);
        } catch (java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }

    private Value operand(UUID playerId, Operand operand) {
        return switch (operand) {
            case LiteralOperand literal -> literal.value();
            case VariableOperand variable -> valueFor(playerId, variable.variableKey()).orElseThrow(() ->
                new IllegalArgumentException("Unknown Variable: " + variable.variableKey())).value();
            case ExternalOperand external -> externalValue(playerId, external.externalKey());
        };
    }

    private static boolean compare(Value left, Value right, Comparison comparison) {
        if (left.type() != right.type()) throw new IllegalArgumentException("Condition operands have incompatible types");
        int order = switch (left) {
            case BooleanValue value -> Boolean.compare(value.value(), ((BooleanValue) right).value());
            case IntegerValue value -> Long.compare(value.value(), ((IntegerValue) right).value());
            case DecimalValue value -> new BigDecimal(value.value()).compareTo(new BigDecimal(((DecimalValue) right).value()));
            case EnumValue value -> value.value().compareTo(((EnumValue) right).value());
        };
        if ((left instanceof BooleanValue || left instanceof EnumValue)
            && comparison != Comparison.EQ && comparison != Comparison.NEQ) {
            throw new IllegalArgumentException("Ordering is not supported for " + left.type().name().toLowerCase());
        }
        return switch (comparison) {
            case EQ -> order == 0;
            case NEQ -> order != 0;
            case GT -> order > 0;
            case GTE -> order >= 0;
            case LT -> order < 0;
            case LTE -> order <= 0;
        };
    }

    record PreparedActivation(Snapshot snapshot, Set<String> resetKeys, long resetEpoch) {
        PreparedActivation {
            resetKeys = Set.copyOf(resetKeys);
        }
    }
    record MutationTransitionResult(MutationResult mutation,
                                    java.util.List<StoryStateDatabase.ClaimedTransition> claimedTransitions) {}
    @FunctionalInterface interface TransitionPlanner {
        java.util.List<StoryStateDatabase.TransitionRequest> plan(Mutation mutation, StoryStateDatabase.ValueChange change);
    }
    record ClaimedTransitionEvent(UUID playerId, String triggerKey, String receiptId,
                                  StoryStateDatabase.DeliveryPolicy deliveryPolicy,
                                  String questKey, String rewardKey) {}
    record QuarantineExport(Path path, int rows) {}
    private record ResetMark(long epoch, String namespace, String variableKey) {}
    record ResetEvent(StoryStateDatabase.ResetOutcome outcome,
                      java.util.List<QuestCompletionDispatcher.CommittedCompletion> clearedCompletions) {}
    record ValueKey(String variableKey, String subject) {}
    record StoredValue(Value value, long revision) {}
    record Subscription(Set<String> variableKeys, Consumer<CommittedChange> consumer) {}
    record CompletionKey(UUID playerId, String questKey) {}
    record Snapshot(String namespace, Map<String, StoryVariableDefinition> definitions,
                    ConcurrentHashMap<ValueKey, StoredValue> values,
                    ConcurrentHashMap<CompletionKey, StoryStateDatabase.CompletionRecord> completions) {
        static Snapshot empty() {
            return new Snapshot(null, Map.of(), new ConcurrentHashMap<>(), new ConcurrentHashMap<>());
        }
    }
}
