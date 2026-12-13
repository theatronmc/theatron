package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.FurnitureBedContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;

import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * {@code theatron:furniture-beds} as Content binds it: server thread, a stopped Content answers CANCELLED and a request that throws
 * answers FAILED; everything else is the {@link Beds} runtime's ({@link ContentFurnitureBeds}). Module-scoped with
 * {@link ContentFurnitureRuntime}.
 */
final class ContentFurnitureBedRequests implements FurnitureBedContract, AutoCloseable {

    /** What lays a player on a bed: the bed runtime, which runs the click's admission and lies the player down. */
    interface Beds {
        EffectOperation<Rested> request(Request request);
    }

    private final Beds beds;
    private final BooleanSupplier serverThread;
    private final Logger logger;
    private boolean closed;

    ContentFurnitureBedRequests(Beds beds, BooleanSupplier serverThread, Logger logger) {
        this.beds = Objects.requireNonNull(beds, "beds");
        this.serverThread = Objects.requireNonNull(serverThread, "serverThread");
        this.logger = Objects.requireNonNull(logger, "logger");
    }

    @Override public EffectOperation<Rested> request(Request request) {
        Objects.requireNonNull(request, "request");
        if (!serverThread.getAsBoolean()) throw new IllegalStateException("Furniture beds require the server thread");
        if (closed) return done(Rested.refused(AbilityOutcome.CANCELLED, "Content stopped"));
        try {
            return beds.request(request);
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "A furniture bed request failed", failure);
            return done(Rested.refused(AbilityOutcome.FAILED, "the server failed while laying the player down"));
        }
    }

    static EffectOperation<Rested> done(Rested rested) {
        return new EffectOperation<>(UUID.randomUUID(), CompletableFuture.completedFuture(rested));
    }

    @Override public void close() { closed = true; }
}
