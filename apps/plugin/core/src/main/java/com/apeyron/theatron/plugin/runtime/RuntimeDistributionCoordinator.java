package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.plugin.link.Frames;
import com.google.gson.JsonObject;

import java.util.function.BiConsumer;
import java.util.function.Consumer;

/** Serializes provisioning notices; the Engine's delivery ledger is the durable restart queue. */
public final class RuntimeDistributionCoordinator implements AutoCloseable {
    public enum Readiness { READY, RESTART_REQUIRED, FAILED }

    private final BiConsumer<JsonObject, Consumer<Readiness>> provision;
    private final Consumer<Frames.DeploymentAvailable> activate;
    private final Consumer<Frames.DeploymentAvailable> defer;
    private final Consumer<Frames.DeploymentAvailable> fail;
    private JsonObject queued;
    private Frames.DeploymentAvailable pending;
    private java.time.Instant latestRequest;
    private boolean running;
    private boolean closed;
    private boolean suspended;
    private java.util.concurrent.CompletableFuture<Void> idle = java.util.concurrent.CompletableFuture.completedFuture(null);
    private long epoch;
    private long linkGeneration;

    public RuntimeDistributionCoordinator(
        BiConsumer<JsonObject, Consumer<Readiness>> provision,
        Consumer<Frames.DeploymentAvailable> activate,
        Consumer<Frames.DeploymentAvailable> defer,
        Consumer<Frames.DeploymentAvailable> fail
    ) {
        this.provision = provision;
        this.activate = activate;
        this.defer = defer;
        this.fail = fail;
    }

    public synchronized void accept(JsonObject update, Frames.DeploymentAvailable deployment) {
        if (closed || suspended) return;
        if (deployment != null) {
            java.time.Instant requested = java.time.Instant.parse(deployment.requestedAt());
            if (latestRequest != null && requested.isBefore(latestRequest)) return;
            latestRequest = requested;
        }
        queued = update.deepCopy();
        if (deployment != null) pending = deployment;
        drain();
    }

    public synchronized void clear() {
        epoch++;
        queued = null;
        pending = null;
        latestRequest = null;
    }

    public synchronized java.util.concurrent.CompletableFuture<Void> suspend() {
        suspended = true;
        linkGeneration++;
        clear();
        return idle;
    }

    public synchronized long resume() {
        if (!closed) suspended = false;
        return ++linkGeneration;
    }

    public synchronized void fromLink(long generation, Runnable frame) {
        if (!closed && !suspended && generation == linkGeneration) frame.run();
    }

    private void drain() {
        if (running || queued == null || closed || suspended) return;
        JsonObject update = queued;
        queued = null;
        running = true;
        idle = new java.util.concurrent.CompletableFuture<>();
        long ticket = epoch;
        var finished = new java.util.concurrent.atomic.AtomicBoolean();
        Consumer<Readiness> completion = readiness -> {
            if (finished.compareAndSet(false, true)) complete(ticket, readiness);
        };
        try {
            provision.accept(update, completion);
        } catch (RuntimeException failure) {
            completion.accept(Readiness.FAILED);
            throw failure;
        }
    }

    private synchronized void complete(long ticket, Readiness readiness) {
        running = false;
        idle.complete(null);
        if (closed) return;
        if (ticket == epoch && queued == null && pending != null) {
            if (readiness == Readiness.READY) {
                Frames.DeploymentAvailable candidate = pending;
                pending = null;
                activate.accept(candidate);
            } else if (readiness == Readiness.RESTART_REQUIRED) {
                defer.accept(pending);
            } else {
                Frames.DeploymentAvailable failed = pending;
                pending = null;
                fail.accept(failed);
            }
        }
        drain();
    }

    @Override
    public synchronized void close() {
        closed = true;
        clear();
    }
}
