package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.story.StoryState;
import com.apeyron.theatron.api.story.StoryWriteContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import java.util.Objects;
import java.util.UUID;
import java.util.function.BooleanSupplier;

/** Thin public boundary over the existing single writer; no second state store or retry queue. */
final class StoryWriteRuntime implements StoryWriteContract, AutoCloseable {
    private final StoryState state;
    private final StoryExtensionRuntime reads;
    private final java.util.function.BiPredicate<UUID, String> writable;

    StoryWriteRuntime(StoryState state, BooleanSupplier serverThread, java.util.function.BiPredicate<UUID, String> writable) {
        this.state = Objects.requireNonNull(state);
        this.writable = Objects.requireNonNull(writable);
        this.reads = new StoryExtensionRuntime(state, serverThread);
    }

    @Override public EffectOperation<StoryState.MutationResult> submit(Request request) {
        Objects.requireNonNull(request, "request");
        reads.read(request.playerId(), request.variable()); // Active, server-thread, current typed reference.
        if (!writable.test(request.playerId(), request.variable().key()))
            throw new IllegalStateException("Quest progress is not unlocked for this player");
        UUID id = UUID.randomUUID();
        return new EffectOperation<>(id, state.mutate(new StoryState.Mutation(
            request.playerId(), request.variable().key(), request.operation(), request.operand(),
            "extension-story:" + id)));
    }

    /** Refuses new submissions; already accepted transactions remain owned by StoryState. */
    @Override public void close() { reads.close(); }
}
