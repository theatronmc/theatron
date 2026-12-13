package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.plugin.link.Frames;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class RuntimeIoExecutorTest {

    @TempDir
    Path temp;

    @AfterEach
    void resetMainThreadDetector() {
        RuntimeThreadGuards.setMainThreadDetectorForTests(null);
    }

    @Test
    void failsWhenRuntimeStoreRunsOnTheMainThread() {
        Thread main = Thread.currentThread();
        RuntimeThreadGuards.setMainThreadDetectorForTests(() -> Thread.currentThread() == main);

        IllegalStateException error = assertThrows(
            IllegalStateException.class,
            () -> RuntimeStore.open(temp.resolve("runtime.db")));

        assertEquals("Runtime protetto: SQLite non può girare sul main thread.", error.getMessage());
    }

    @Test
    void runsRuntimeWorkOffTheMainThread() throws Exception {
        Thread main = Thread.currentThread();
        RuntimeThreadGuards.setMainThreadDetectorForTests(() -> Thread.currentThread() == main);

        try (RuntimeIoExecutor executor = new RuntimeIoExecutor("theatron-runtime-test", 1)) {
            String threadName = executor.submit(
                () -> {
                    RuntimeThreadGuards.assertNotMainThread("I/O runtime");
                    return Thread.currentThread().getName();
                },
                () -> "rejected").get(2, TimeUnit.SECONDS);

            assertEquals("theatron-runtime-test", threadName);
        }
    }

    @Test
    void backpressureLeavesThePreviousDeploymentActiveAndReturnsAReadableFailure() throws Exception {
        Path database = temp.resolve("runtime.db");
        try (RuntimeStore store = RuntimeStore.open(database);
             RuntimeIoExecutor executor = new RuntimeIoExecutor("theatron-runtime-test", 1)) {
            store.upsertDeployment(deployment("old"));
            store.activate("acquired-old");
            CountDownLatch release = new CountDownLatch(1);
            CountDownLatch running = new CountDownLatch(1);
            executor.submit(() -> {
                running.countDown();
                await(release);
                return "first";
            }, () -> "rejected");
            assertTrue(running.await(2, TimeUnit.SECONDS));
            executor.submit(() -> {
                await(release);
                return "queued";
            }, () -> "rejected");

            DeploymentStager stager = new DeploymentStager(
                () -> "http://127.0.0.1",
                Optional::empty,
                null,
                null,
                null,
                store,
                temp.resolve("staging"),
                null);
            DeploymentStagingResult result = stager.stageAsync((Frames.DeploymentAvailable) null, executor)
                .get(2, TimeUnit.SECONDS);

            assertEquals(false, result.ok());
            assertEquals(
                "Deployment in coda: riprova tra poco, il deployment precedente resta attivo.",
                result.message());
            assertEquals(Optional.of("acquired-old"), store.activeDeploymentId());
            release.countDown();
        }
    }

    @Test
    void saturatedQueueEventuallyPersistsACriticalInstallationIdentity() throws Exception {
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch running = new CountDownLatch(1);
        InstallationIdentityStore identities = new InstallationIdentityStore(temp.resolve("installation.json"));
        InstallationIdentity identity = new InstallationIdentity(
            "installation-new", "tenant-new", "server-new", "proof-fingerprint",
            "wrapping-fingerprint", "server-token", "proof-key", "wrapping-key");

        try (RuntimeIoExecutor executor = new RuntimeIoExecutor("theatron-runtime-test", 1)) {
            executor.submit(() -> {
                running.countDown();
                await(release);
                return null;
            }, () -> null);
            assertTrue(running.await(2, TimeUnit.SECONDS));
            executor.submit(() -> {
                await(release);
                return null;
            }, () -> null);

            CompletableFuture<Void> persisted = executor.submitCritical(() -> {
                try {
                    identities.save(identity);
                    return null;
                } catch (java.io.IOException error) {
                    throw new IllegalStateException(error);
                }
            });
            assertEquals(false, persisted.isDone());

            release.countDown();
            persisted.get(2, TimeUnit.SECONDS);
            assertEquals(Optional.of(identity), identities.load());
        }
    }

    @Test
    void shutdownLeavesAQueuedInstallationIdentityDurableForTheNextRuntime() throws Exception {
        InstallationIdentityStore pending = new InstallationIdentityStore(
            temp.resolve("pending-installation.json"));
        InstallationIdentityStore active = new InstallationIdentityStore(
            temp.resolve("installation.json"));
        InstallationIdentity identity = new InstallationIdentity(
            "installation-restart", "tenant-restart", "server-restart", "proof-fingerprint",
            "wrapping-fingerprint", "server-token", "proof-key", "wrapping-key");
        pending.save(identity);

        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch running = new CountDownLatch(1);
        RuntimeIoExecutor stopping = new RuntimeIoExecutor("theatron-runtime-test", 1);
        stopping.submit(() -> {
            running.countDown();
            await(release);
            return null;
        }, () -> null);
        assertTrue(running.await(2, TimeUnit.SECONDS));

        CountDownLatch admitted = new CountDownLatch(1);
        AtomicReference<Throwable> stopped = new AtomicReference<>();
        Thread admission = new Thread(() -> {
            try {
                CompletableFuture<Void> queued = stopping.submitCritical(() -> null);
                admitted.countDown();
                queued.get();
            } catch (Throwable error) {
                stopped.set(error);
            }
        });
        admission.start();
        assertTrue(admitted.await(2, TimeUnit.SECONDS));
        stopping.close();
        release.countDown();
        admission.join(TimeUnit.SECONDS.toMillis(2));

        assertFalse(admission.isAlive());
        assertNotNull(stopped.get());
        assertEquals(Optional.of(identity), pending.load());

        try (RuntimeIoExecutor restarted = new RuntimeIoExecutor("theatron-runtime-restarted", 1)) {
            restarted.submitCritical(() -> {
                try {
                    InstallationIdentity recovered = pending.load().orElseThrow();
                    active.save(recovered);
                    pending.delete();
                    return null;
                } catch (java.io.IOException error) {
                    throw new IllegalStateException(error);
                }
            }).get(2, TimeUnit.SECONDS);
        }
        assertEquals(Optional.of(identity), active.load());
        assertEquals(Optional.empty(), pending.load());
    }

    private static RuntimeDeployment deployment(String id) {
        return new RuntimeDeployment(
            id,
            "delivery-" + id,
            "acquired-" + id,
            "snapshot-" + id,
            RuntimeDeploymentStatus.STAGED,
            new byte[] {1});
    }

    private static void await(CountDownLatch latch) {
        try {
            latch.await(2, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AssertionError(e);
        }
    }
}
