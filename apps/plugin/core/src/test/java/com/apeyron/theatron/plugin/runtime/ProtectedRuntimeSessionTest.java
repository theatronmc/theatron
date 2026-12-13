package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.plugin.link.Frames;
import com.apeyron.theatron.plugin.link.TheatronHttp;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CompletionException;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.logging.Logger;
import static org.junit.jupiter.api.Assertions.*;

final class ProtectedRuntimeSessionTest {
    @TempDir Path temp;
    private static final String HASH = "a".repeat(64);

    @Test void reportsTheConcreteFailureBehindCompletionWrappers() {
        IllegalStateException concrete = new IllegalStateException("runtime detail");
        assertSame(concrete, ProtectedRuntimeSession.rootCause(
            new CompletionException(new CompletionException(concrete))));
    }

    @Test void persistedActiveRowDoesNotAcknowledgeApplicationBeforeSuccessfulRestore() throws Exception {
        Path directory = temp.resolve("runtime");
        try (RuntimeStore store = RuntimeStore.open(directory.resolve("runtime.sqlite"))) {
            store.upsertDeployment(new RuntimeDeployment("acquired", "delivery", "acquired", HASH,
                RuntimeDeploymentStatus.STAGED, new byte[] {1}));
            store.activate("acquired");
        }
        List<String> frames = new CopyOnWriteArrayList<>();
        try (RuntimeIoExecutor io = new RuntimeIoExecutor("session-test-io", 2)) {
            ProtectedRuntimeSession session = session(directory, io, frames);
            session.accept(notice()).get(5, TimeUnit.SECONDS);
            session.restoreActive().get(5, TimeUnit.SECONDS);
            session.accept(notice()).get(5, TimeUnit.SECONDS);
            assertTrue(frames.isEmpty(), "An unreadable envelope must not be reported applied from the SQLite pointer alone");
        }
    }

    @Test void aDeploymentWithATamperedSignatureNeverReachesCodeAdmission() throws Exception {
        SealedRuntimeFixture sealer = new SealedRuntimeFixture("tenant", "server", "installation", "wrapping");
        byte[] envelope = sealer.seal("acquired", "runtime:tampered".getBytes(java.nio.charset.StandardCharsets.UTF_8), "paper-1.21.4");
        assertEquals(0, admissionsFor(sealer, SealedRuntimeFixture.withFlippedSignature(envelope), "tampered"),
            "Code admission follows signature and binding verification, never precedes it");
        assertEquals(1, admissionsFor(sealer, envelope, "intact"), "The untampered envelope reaches admission, so the refusal is the signature's");
    }

    private int admissionsFor(SealedRuntimeFixture sealer, byte[] envelope, String name) throws Exception {
        Path directory = temp.resolve(name);
        try (RuntimeStore store = RuntimeStore.open(directory.resolve("runtime.sqlite"))) {
            store.upsertDeployment(new RuntimeDeployment("acquired", "delivery", "acquired", HASH,
                RuntimeDeploymentStatus.STAGED, envelope));
            store.activate("acquired");
        }
        java.util.concurrent.atomic.AtomicInteger admissions = new java.util.concurrent.atomic.AtomicInteger();
        try (RuntimeIoExecutor io = new RuntimeIoExecutor("session-test-io", 2)) {
            ProtectedRuntimeSession session = new ProtectedRuntimeSession(directory, io, () -> Optional.of(sealer.identity()),
                () -> "http://127.0.0.1:1", () -> Optional.of("token"), sealer::rootPublicKeyPem, TheatronHttp.newClient(Runnable::run),
                (store, owner) -> new RuntimeActivationCoordinator(store, new RuntimeSnapshotReader(), List.of()),
                frame -> { }, Logger.getAnonymousLogger(), (opened, owner) -> {
                    admissions.incrementAndGet();
                    return Optional.of(ActivationResult.failed("test", "Admission observed"));
                });
            session.restoreActive().get(5, TimeUnit.SECONDS);
        }
        return admissions.get();
    }

    @Test void saturatedIoLaneRetainsLatestWorkWithoutOpeningTheStore() throws Exception {
        List<String> frames = new CopyOnWriteArrayList<>();
        CountDownLatch entered = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        try (RuntimeIoExecutor io = new RuntimeIoExecutor("session-test-io", 1)) {
            io.submit(() -> { entered.countDown(); try { release.await(); } catch (InterruptedException e) { Thread.currentThread().interrupt(); } return null; }, () -> null);
            assertTrue(entered.await(5, TimeUnit.SECONDS));
            io.submit(() -> null, () -> null);
            try {
                ProtectedRuntimeSession session = session(temp.resolve("runtime"), io, frames);
                var pending = session.accept(notice());
                assertFalse(pending.isDone());
                assertTrue(frames.isEmpty());
                assertFalse(Files.exists(temp.resolve("runtime/runtime.sqlite")));
                session.cancelPending();
                pending.get(5, TimeUnit.SECONDS);
            } finally { release.countDown(); }
        }
    }

    @Test void identityCleanupDeactivatesAndRemovesOnlyItsRuntimeWorkspace() throws Exception {
        Path directory = temp.resolve("runtime");
        Files.createDirectories(directory);
        Files.writeString(directory.resolve("runtime.sqlite"), "unreadable database");
        Files.writeString(temp.resolve("outside.txt"), "keep");
        try (RuntimeIoExecutor io = new RuntimeIoExecutor("session-test-io", 2)) {
            ProtectedRuntimeSession session = session(directory, io, new CopyOnWriteArrayList<>());
            io.submitCritical(() -> { try { session.clear(); } catch (Exception e) { throw new RuntimeException(e); } return null; }).get(5, TimeUnit.SECONDS);
            assertFalse(Files.exists(directory));
            assertEquals("keep", Files.readString(temp.resolve("outside.txt")));
        }
    }

    private static ProtectedRuntimeSession session(Path directory, RuntimeIoExecutor io, List<String> frames) {
        return session(directory, io, frames, ProtectedRuntimeSession.RestoreAdmission.NONE);
    }

    private static ProtectedRuntimeSession session(Path directory, RuntimeIoExecutor io, List<String> frames,
            ProtectedRuntimeSession.RestoreAdmission admission) {
        InstallationIdentity identity = new InstallationIdentity("installation", "tenant", "server", "proof", "wrapping", "token", "", "");
        return new ProtectedRuntimeSession(directory, io, () -> Optional.of(identity), () -> "http://127.0.0.1:1",
            () -> Optional.of("token"), () -> "", TheatronHttp.newClient(Runnable::run),
            (store, owner) -> new RuntimeActivationCoordinator(store, new RuntimeSnapshotReader(), List.of()),
            frames::add, Logger.getAnonymousLogger(), admission);
    }

    private static Frames.DeploymentAvailable notice() {
        return Frames.deploymentAvailable(com.google.gson.JsonParser.parseString("""
            {"available":true,"deliveryId":"delivery","acquiredDeploymentId":"acquired",
             "runtimeSnapshotContentHash":"%s","protocolVersion":2,"runtimeEnvelopePath":"/envelope",
             "runtimeEnvelopeSizeBytes":1,"assetEnvelopeCount":0,"assetEnvelopeRefs":[],"requestedAt":"2026-09-06T00:00:00Z"}
            """.formatted(HASH)).getAsJsonObject());
    }
}
