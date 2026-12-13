package com.apeyron.theatron.api.story;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.Registration;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletionStage;
import java.util.function.Consumer;

/** Single typed Story writer and committed-change source, owned by the Quest module. */
public interface StoryState extends StoryValues {
    Capability<StoryState> CAPABILITY = new Capability<>("story-state", StoryState.class);
    enum MutationOperation { SET, ADD }

    record Mutation(
        UUID playerId,
        String variableKey,
        MutationOperation operation,
        Value operand,
        String causationId
    ) {
        public Mutation {
            // Null attribution is valid only for server Variables; the owning runtime enforces scope.
            Objects.requireNonNull(variableKey, "variableKey");
            Objects.requireNonNull(operation, "operation");
            Objects.requireNonNull(causationId, "causationId");
        }
    }

    record CommittedChange(UUID playerId, String variableKey, Value value, long revision, Value previousValue) {
        public CommittedChange(UUID playerId, String variableKey, Value value, long revision) {
            this(playerId, variableKey, value, revision, null);
        }
    }

    /** Completes only after the owning runtime's durable mutation protocol. */
    CompletionStage<MutationResult> mutate(Mutation mutation);

    /** Receives committed changes only for the requested Variable dependencies. */
    Registration subscribe(Set<String> variableKeys, Consumer<CommittedChange> consumer);

    record MutationResult(boolean changed, boolean replayed, long revision) {}
}
