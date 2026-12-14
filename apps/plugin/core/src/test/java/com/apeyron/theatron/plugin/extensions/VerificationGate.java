package com.apeyron.theatron.plugin.extensions;

import com.apeyron.theatron.plugin.runtime.RuntimeIoExecutor;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

/** Hold the coordinator's single worker until the test has observed the pending activation. */
public final class VerificationGate implements AutoCloseable {
    private final CompletableFuture<Void> release = new CompletableFuture<>();
    private final CompletableFuture<Void> gate;

    public VerificationGate(ExtensionCoordinator coordinator) throws ReflectiveOperationException {
        var field = ExtensionCoordinator.class.getDeclaredField("io");
        field.setAccessible(true);
        var worker = (RuntimeIoExecutor) field.get(coordinator);
        gate = worker.submit(release::join, () -> { throw new AssertionError("Admission queue full"); });
    }

    @Override public void close() throws Exception {
        release.complete(null);
        gate.get(5, TimeUnit.SECONDS);
    }
}
