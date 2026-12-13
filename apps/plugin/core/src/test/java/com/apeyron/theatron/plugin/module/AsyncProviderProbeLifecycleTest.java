package com.apeyron.theatron.plugin.module;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.api.provider.ProviderCapabilities;
import com.apeyron.theatron.api.provider.ProviderProbePlan;
import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.apeyron.theatron.plugin.BuildIdentity;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.AbstractExecutorService;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;
import org.bukkit.Bukkit;
import org.bukkit.plugin.Plugin;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.plugin.PluginMock;

final class AsyncProviderProbeLifecycleTest {
    private static final List<String> activationOrder = new CopyOnWriteArrayList<>();
    private PluginMock kernel;
    private ModuleManager manager;

    @BeforeEach
    void setUp() throws IOException {
        MockBukkit.mock();
        kernel = MockBukkit.createMockPlugin("Theatron");
        MockBukkit.createMockPlugin("dynmap");
        manager = new ModuleManager(kernel, ignored -> {});
        BlockingProbeModule.reset();
        DependentModule.reset();
        HealthyModule.reset();
        RetryProbeModule.reset();
        activationOrder.clear();
    }

    @AfterEach
    void tearDown() {
        manager.close();
        BlockingProbeModule.releasePrepare.countDown();
        MockBukkit.unmock();
    }

    @Test
    @Timeout(5)
    void returnsWithoutWaitingAndActivatesOnlyAfterOffMainPreparationAndMainVerification()
        throws Exception {
        writeModule("map.jar", "map", BlockingProbeModule.class, List.of(), true);
        AtomicBoolean completed = new AtomicBoolean();
        Thread caller = Thread.currentThread();

        manager.loadAll(Map.of(), () -> completed.set(true));

        pumpMainThreadUntil(BlockingProbeModule.prepareEntered);
        assertNotEquals(caller, BlockingProbeModule.prepareThread.get());
        assertFalse(BlockingProbeModule.enabled.get());
        assertFalse(completed.get());
        assertTrue(manager.providerEvidence().isEmpty());

        BlockingProbeModule.releasePrepare.countDown();
        pumpMainThreadUntil(completed);

        assertEquals(caller, BlockingProbeModule.verifyThread.get());
        assertTrue(BlockingProbeModule.enabled.get());
        assertTrue(manager.enabledIds().contains("map"));
        assertTrue(manager.providerEvidence().getFirst().candidate().probe().usable());
    }

    @Test
    @Timeout(5)
    void requiredModuleWaitsUntilProviderProbeHasCompleted() throws Exception {
        writeModule("01-map.jar", "map", BlockingProbeModule.class, List.of(), true);
        writeModule("02-dependent.jar", "dependent", DependentModule.class, List.of("map"), false);
        AtomicBoolean completed = new AtomicBoolean();

        manager.loadAll(Map.of(), () -> completed.set(true));

        pumpMainThreadUntil(BlockingProbeModule.prepareEntered);
        assertFalse(DependentModule.enabled.get());
        BlockingProbeModule.releasePrepare.countDown();
        pumpMainThreadUntil(completed);

        assertTrue(DependentModule.enabled.get());
        assertEquals(List.of("map", "dependent"), activationOrder);
    }

    @Test
    @Timeout(5)
    void closeCancelsPendingPreparationAndIgnoresLateCompletion() throws Exception {
        writeModule("map.jar", "map", BlockingProbeModule.class, List.of(), true);
        AtomicBoolean completed = new AtomicBoolean();

        manager.loadAll(Map.of(), () -> completed.set(true));
        pumpMainThreadUntil(BlockingProbeModule.prepareEntered);

        manager.close();
        assertFalse(BlockingProbeModule.enabled.get());
        assertFalse(BlockingProbeModule.disabled.get());
        assertFalse(completed.get());
        assertTrue(manager.enabledIds().isEmpty());

        BlockingProbeModule.releasePrepare.countDown();
        waitUntil(BlockingProbeModule.prepareExited);

        assertTrue(BlockingProbeModule.prepareExited.get());
        assertFalse(BlockingProbeModule.disabled.get());
        assertFalse(BlockingProbeModule.cleanupRaced.get());
    }

    @Test
    @Timeout(5)
    void timeoutAdvancesHealthySiblingBeforeNonCooperativePreparationExits() throws Exception {
        writeModule("01-map.jar", "map", BlockingProbeModule.class, List.of(), true);
        writeModule("02-healthy.jar", "healthy", HealthyModule.class, List.of(), false);
        AtomicBoolean completed = new AtomicBoolean();

        manager.loadAll(Map.of(), () -> completed.set(true));
        pumpMainThreadUntil(BlockingProbeModule.prepareEntered);

        MockBukkit.getMock().getScheduler().performTicks(99);
        assertFalse(completed.get());
        assertFalse(HealthyModule.enabled.get());

        MockBukkit.getMock().getScheduler().performOneTick();

        assertTrue(completed.get());
        assertTrue(HealthyModule.enabled.get());
        assertFalse(BlockingProbeModule.enabled.get());
        assertFalse(manager.providerEvidence().getFirst().candidate().probe().usable());
        assertFalse(BlockingProbeModule.disabled.get());
        assertFalse(BlockingProbeModule.prepareExited.get());
        assertTrue(manager.failedReasons().get("map").contains("timed out"));

        BlockingProbeModule.releasePrepare.countDown();
        pumpMainThreadUntil(BlockingProbeModule.disabled);

        assertFalse(BlockingProbeModule.enabled.get());
        assertTrue(BlockingProbeModule.disabled.get());
        assertEquals(Thread.currentThread(), BlockingProbeModule.disableThread.get());
        assertTrue(BlockingProbeModule.prepareExited.get());
        assertFalse(BlockingProbeModule.cleanupRaced.get());
        assertTrue(HealthyModule.enabled.get());
        assertNull(BlockingProbeModule.verifyThread.get());
        assertFalse(manager.providerEvidence().getFirst().candidate().probe().usable());
        assertTrue(manager.failedReasons().get("map").contains("timed out"));
    }

    @Test
    @Timeout(5)
    void timedOutPreparationSuppressesRepeatedWorkersAndRemainsOwnedThroughShutdown()
        throws Exception {
        writeModule("map.jar", "map", BlockingProbeModule.class, List.of(), true);
        AtomicBoolean firstCompleted = new AtomicBoolean();

        manager.loadAll(Map.of(), () -> firstCompleted.set(true));
        pumpMainThreadUntil(BlockingProbeModule.prepareEntered);
        MockBukkit.getMock().getScheduler().performTicks(100);
        assertTrue(firstCompleted.get());

        AtomicInteger rescansCompleted = new AtomicInteger();
        for (int attempt = 0; attempt < 3; attempt++) {
            manager.loadAll(Map.of(), rescansCompleted::incrementAndGet);
        }
        pumpMainThreadUntil(rescansCompleted, 3);

        assertEquals(1, BlockingProbeModule.preparations.get());
        assertEquals(1, BlockingProbeModule.instances.get());
        assertFalse(BlockingProbeModule.prepareExited.get());
        assertTrue(manager.failedReasons().get("map").contains("still stopping"));
        assertFalse(manager.providerEvidence().getFirst().candidate().probe().usable());

        manager.close();
        BlockingProbeModule.releasePrepare.countDown();
        waitUntil(BlockingProbeModule.prepareExited);

        assertEquals(1, BlockingProbeModule.exits.get());
        assertFalse(BlockingProbeModule.disabled.get());
        assertFalse(BlockingProbeModule.cleanupRaced.get());
    }

    @Test
    @Timeout(5)
    void timedOutModuleCanRetryAfterItsDeferredCleanupCompletes() throws Exception {
        writeModule("map.jar", "map", BlockingProbeModule.class, List.of(), true);
        AtomicBoolean firstCompleted = new AtomicBoolean();

        manager.loadAll(Map.of(), () -> firstCompleted.set(true));
        pumpMainThreadUntil(BlockingProbeModule.prepareEntered);
        MockBukkit.getMock().getScheduler().performTicks(100);
        assertTrue(firstCompleted.get());

        BlockingProbeModule.releasePrepare.countDown();
        pumpMainThreadUntil(BlockingProbeModule.disabled);

        AtomicBoolean retryCompleted = new AtomicBoolean();
        manager.loadAll(Map.of(), () -> retryCompleted.set(true));
        pumpMainThreadUntil(retryCompleted);

        assertEquals(2, BlockingProbeModule.preparations.get());
        assertEquals(2, BlockingProbeModule.instances.get());
        assertTrue(BlockingProbeModule.enabled.get());
    }

    @Test
    @Timeout(5)
    void rejectedDiscoveryHandoffIsRecoveredWithQueuedRescansOnNextMainLoad()
        throws Exception {
        RejectingMainScheduler scheduler = useRejectingMainScheduler();
        writeModule("healthy.jar", "healthy", HealthyModule.class, List.of(), false);
        scheduler.rejectNext(2);
        AtomicInteger completed = new AtomicInteger();

        manager.loadAll(Map.of(), completed::incrementAndGet);
        manager.loadAll(Map.of(), completed::incrementAndGet);
        assertTrue(scheduler.awaitRejections(), "discovery recovery handoff was not rejected");
        manager.loadAll(Map.of(), completed::incrementAndGet);
        pumpMainThreadUntil(completed, 3);

        assertTrue(HealthyModule.enabled.get());
        assertEquals(1, HealthyModule.instances.get());
    }

    @Test
    @Timeout(5)
    void rejectedDiscoveryTransitionSerializesConcurrentRescanBeforePublishingRecovery()
        throws Exception {
        RejectingMainScheduler scheduler = useRejectingMainScheduler();
        writeModule("healthy.jar", "healthy", HealthyModule.class, List.of(), false);
        scheduler.pauseNextRejection();
        List<String> completions = new CopyOnWriteArrayList<>();

        manager.loadAll(Map.of(), () -> completions.add("rejected"));
        assertTrue(scheduler.awaitPausedRejection(), "discovery handoff was not attempted");

        Object lifecycleLock = loadLifecycleLock();
        AtomicBoolean rescanReturned = new AtomicBoolean();
        Thread rescan;
        synchronized (lifecycleLock) {
            scheduler.releasePausedRejection();
            assertTrue(scheduler.awaitRejectorBlocked(),
                "rejected discovery did not serialize its lifecycle transition");
            rescan = new Thread(() -> {
                manager.loadAll(Map.of(), () -> completions.add("rescan"));
                rescanReturned.set(true);
            }, "concurrent-module-rescan");
            rescan.start();
            assertTrue(awaitBlocked(rescan),
                "concurrent rescan did not serialize with rejected discovery");
            assertFalse(rescanReturned.get());
        }

        rescan.join(2_000);
        assertFalse(rescan.isAlive(), "concurrent rescan did not return");
        pumpMainThreadUntilSize(completions, 2);

        assertEquals(List.of("rejected", "rescan"), completions);
        assertTrue(HealthyModule.enabled.get());
        assertEquals(1, HealthyModule.instances.get());
    }

    @Test
    @Timeout(5)
    void closeWaitsForInFlightDiscoverySubmissionThenCancelsItWithoutScanning()
        throws Exception {
        Path modules = kernel.getDataFolder().toPath().resolve("modules");
        assertFalse(Files.exists(modules));
        GatedExecutorService executor = useGatedDiscoveryExecutor();
        AtomicReference<Throwable> loadFailure = new AtomicReference<>();
        Thread loading = new Thread(() -> {
            try {
                manager.loadAll(Map.of(), () -> {});
            } catch (Throwable failure) {
                loadFailure.set(failure);
            }
        }, "module-load-submission");
        loading.start();
        assertTrue(executor.awaitSubmission(), "discovery submission did not start");

        AtomicBoolean closeReturned = new AtomicBoolean();
        Thread closing = new Thread(() -> {
            manager.close();
            closeReturned.set(true);
        }, "module-manager-close");
        closing.start();
        assertTrue(awaitBlocked(closing),
            "close completed before the in-flight discovery future was published");
        assertFalse(closeReturned.get());

        executor.releaseSubmission();
        loading.join(2_000);
        closing.join(2_000);

        assertFalse(loading.isAlive(), "module load submission did not return");
        assertFalse(closing.isAlive(), "module manager close did not return");
        assertNull(loadFailure.get(), "post-close executor rejection escaped loadAll");
        assertTrue(closeReturned.get());
        assertFalse(Files.exists(modules), "discovery scanned the module directory after close");
    }

    @Test
    @Timeout(5)
    void cancelledBeforeFilesystemAdmissionReturnsPromptlyAndNeverBeginsIo()
        throws Exception {
        Path modules = kernel.getDataFolder().toPath().resolve("modules");
        assertFalse(Files.exists(modules));
        CountDownLatch admitted = new CountDownLatch(1);
        CountDownLatch releaseDiscovery = new CountDownLatch(1);
        CountDownLatch closeCompleted = new CountDownLatch(1);
        AtomicReference<Thread> worker = new AtomicReference<>();
        installDiscoveryAdmissionObserver(() -> {
            worker.set(Thread.currentThread());
            admitted.countDown();
            awaitIgnoringInterrupt(releaseDiscovery);
        });

        manager.loadAll(Map.of(), () -> {});
        assertTrue(admitted.await(2, TimeUnit.SECONDS), "discovery worker was not admitted");
        Thread closing = new Thread(() -> {
            manager.close();
            closeCompleted.countDown();
        }, "module-manager-pre-discovery-close");
        closing.start();
        boolean bounded;
        try {
            bounded = closeCompleted.await(75, TimeUnit.MILLISECONDS);
        } finally {
            releaseDiscovery.countDown();
        }
        closing.join(2_000);
        worker.get().join(2_000);

        assertTrue(bounded, "close waited for discovery that had not started filesystem I/O");
        assertFalse(closing.isAlive(), "module manager close did not return");
        assertFalse(worker.get().isAlive(), "cancelled discovery worker did not exit");
        assertFalse(Files.exists(modules),
            "cancelled discovery began filesystem work after close returned");
    }

    @Test
    @Timeout(5)
    void filesystemAdmissionBeforeCloseIsClassifiedAsRunningAndWaitedOnlyToBudget()
        throws Exception {
        Path modules = kernel.getDataFolder().toPath().resolve("modules");
        assertFalse(Files.exists(modules));
        CountDownLatch filesystemAdmitted = new CountDownLatch(1);
        CountDownLatch releaseDiscovery = new CountDownLatch(1);
        CountDownLatch closeCompleted = new CountDownLatch(1);
        AtomicReference<Thread> worker = new AtomicReference<>();
        AtomicBoolean loadCompleted = new AtomicBoolean();
        installDiscoveryFilesystemAdmissionObserver(() -> {
            worker.set(Thread.currentThread());
            filesystemAdmitted.countDown();
            awaitIgnoringInterrupt(releaseDiscovery);
        });

        manager.loadAll(Map.of(), () -> loadCompleted.set(true));
        assertTrue(filesystemAdmitted.await(2, TimeUnit.SECONDS),
            "discovery did not cross filesystem admission");
        Thread closing = new Thread(() -> {
            manager.close();
            closeCompleted.countDown();
        }, "module-manager-post-admission-close");
        closing.start();
        assertFalse(closeCompleted.await(40, TimeUnit.MILLISECONDS),
            "close revoked discovery already classified as filesystem-running");
        boolean bounded;
        try {
            bounded = closeCompleted.await(460, TimeUnit.MILLISECONDS);
        } finally {
            releaseDiscovery.countDown();
        }
        closing.join(2_000);
        worker.get().join(2_000);

        assertTrue(bounded, "close exceeded its bounded discovery shutdown wait");
        assertFalse(closing.isAlive(), "module manager close did not return");
        assertFalse(worker.get().isAlive(), "late discovery worker did not exit");
        assertTrue(Files.isDirectory(modules),
            "filesystem-admitted discovery was incorrectly revoked after close");
        assertFalse(loadCompleted.get(), "late discovery invoked its load completion");
        assertTrue(manager.enabledIds().isEmpty());
    }

    @Test
    @Timeout(5)
    void stuckFilesystemDiscoveryCannotDelayClosePastShutdownBudget() throws Exception {
        writeModule("healthy.jar", "healthy", HealthyModule.class, List.of(), false);
        CountDownLatch scanEntered = new CountDownLatch(1);
        CountDownLatch releaseScan = new CountDownLatch(1);
        CountDownLatch closeCompleted = new CountDownLatch(1);
        AtomicReference<Thread> worker = new AtomicReference<>();
        AtomicBoolean loadCompleted = new AtomicBoolean();
        installDiscoveryFilesystemObserver(() -> {
            worker.set(Thread.currentThread());
            scanEntered.countDown();
            awaitIgnoringInterrupt(releaseScan);
        });

        manager.loadAll(Map.of(), () -> loadCompleted.set(true));
        assertTrue(scanEntered.await(2, TimeUnit.SECONDS), "filesystem discovery did not start");
        Thread closing = new Thread(() -> {
            manager.close();
            closeCompleted.countDown();
        }, "module-manager-stuck-discovery-close");
        closing.start();
        boolean bounded;
        try {
            bounded = closeCompleted.await(500, TimeUnit.MILLISECONDS);
        } finally {
            releaseScan.countDown();
        }
        closing.join(2_000);
        worker.get().join(2_000);

        assertTrue(bounded, "close exceeded its bounded discovery shutdown wait");
        assertFalse(closing.isAlive(), "module manager close did not return");
        assertFalse(worker.get().isAlive(), "late filesystem discovery did not exit");
        assertFalse(loadCompleted.get(), "late discovery completed its cancelled load batch");
        assertEquals(0, HealthyModule.instances.get());
        assertTrue(manager.enabledIds().isEmpty());
        assertTrue(manager.providerEvidence().isEmpty());
    }

    @Test
    @Timeout(5)
    void rejectedLateCleanupHandoffIsRecoveredByNextMainThreadRescan() throws Exception {
        RejectingMainScheduler scheduler = useRejectingMainScheduler();
        writeModule("map.jar", "map", BlockingProbeModule.class, List.of(), true);
        AtomicBoolean firstCompleted = new AtomicBoolean();

        manager.loadAll(Map.of(), () -> firstCompleted.set(true));
        pumpMainThreadUntil(BlockingProbeModule.prepareEntered);
        MockBukkit.getMock().getScheduler().performTicks(100);
        assertTrue(firstCompleted.get());

        scheduler.rejectNext(2);
        BlockingProbeModule.releasePrepare.countDown();
        assertTrue(scheduler.awaitRejections(), "late cleanup handoff was not rejected");
        assertFalse(BlockingProbeModule.disabled.get());

        AtomicBoolean retryCompleted = new AtomicBoolean();
        manager.loadAll(Map.of(), () -> retryCompleted.set(true));
        pumpMainThreadUntil(retryCompleted);

        assertTrue(BlockingProbeModule.disabled.get());
        assertEquals(Thread.currentThread(), BlockingProbeModule.disableThread.get());
        assertEquals(2, BlockingProbeModule.instances.get());
        assertEquals(2, BlockingProbeModule.preparations.get());
        assertTrue(BlockingProbeModule.enabled.get());
    }

    @Test
    @Timeout(5)
    void discoveryFailurePreservesLiveModulesAndCompletesQueuedRescans() throws Exception {
        writeModule("healthy.jar", "healthy", HealthyModule.class, List.of(), false);
        ModuleManagerTestSupport.loadAndWait(manager, Map.of());
        assertTrue(manager.enabledIds().contains("healthy"));

        Path modules = kernel.getDataFolder().toPath().resolve("modules");
        Files.delete(modules.resolve("healthy.jar"));
        Files.delete(modules);
        Files.writeString(modules, "not a directory", StandardCharsets.UTF_8);
        AtomicBoolean firstCompleted = new AtomicBoolean();
        AtomicBoolean secondCompleted = new AtomicBoolean();

        manager.loadAll(Map.of(), () -> firstCompleted.set(true));
        manager.loadAll(Map.of(), () -> secondCompleted.set(true));
        pumpMainThreadUntil(secondCompleted);

        assertTrue(firstCompleted.get());
        assertTrue(manager.enabledIds().contains("healthy"));
        assertFalse(HealthyModule.disabled.get());
        assertTrue(manager.failedReasons().containsKey("modules"));
    }

    @Test
    @Timeout(5)
    void candidateDiscoveryAndDescriptorParsingFinishAsynchronously() throws Exception {
        writeModule("healthy.jar", "healthy", HealthyModule.class, List.of(), false);
        AtomicBoolean completed = new AtomicBoolean();

        manager.loadAll(Map.of(), () -> completed.set(true));

        assertFalse(completed.get());
        assertFalse(HealthyModule.enabled.get());
        pumpMainThreadUntil(completed);
        assertTrue(HealthyModule.enabled.get());
        assertEquals(Thread.currentThread(), HealthyModule.enableThread.get());
    }

    @Test
    @Timeout(5)
    void failedProviderEvidenceIsReprobedOnALaterRescan() throws Exception {
        writeModule("retry.jar", "retry", RetryProbeModule.class, List.of(), true);
        AtomicBoolean firstComplete = new AtomicBoolean();

        manager.loadAll(Map.of(), () -> firstComplete.set(true));
        pumpMainThreadUntil(firstComplete);

        assertFalse(manager.enabledIds().contains("retry"));
        assertFalse(manager.providerEvidence().getFirst().candidate().probe().usable());
        assertEquals(1, RetryProbeModule.probes.get());

        RetryProbeModule.passes.set(true);
        AtomicBoolean secondComplete = new AtomicBoolean();
        manager.loadAll(Map.of(), () -> secondComplete.set(true));
        pumpMainThreadUntil(secondComplete);

        assertTrue(manager.enabledIds().contains("retry"));
        assertTrue(manager.providerEvidence().getFirst().candidate().probe().usable());
        assertEquals(2, RetryProbeModule.probes.get());
    }

    @Test
    @Timeout(5)
    void failingCompletionCallbackDoesNotStrandAQueuedRescan() throws Exception {
        writeModule("healthy.jar", "healthy", HealthyModule.class, List.of(), false);
        AtomicBoolean secondComplete = new AtomicBoolean();

        manager.loadAll(() -> { throw new IllegalStateException("callback failed"); });
        manager.loadAll(() -> secondComplete.set(true));

        pumpMainThreadUntil(secondComplete);
        assertTrue(manager.enabledIds().contains("healthy"));
    }

    private void pumpMainThreadUntil(AtomicBoolean completed) throws InterruptedException {
        long deadline = System.nanoTime() + Duration.ofSeconds(2).toNanos();
        while (!completed.get() && System.nanoTime() < deadline) {
            MockBukkit.getMock().getScheduler().performOneTick();
            Thread.sleep(5);
        }
        assertTrue(completed.get(), "module load completion was not delivered");
    }

    private void pumpMainThreadUntil(AtomicInteger completed, int expected)
        throws InterruptedException {
        long deadline = System.nanoTime() + Duration.ofSeconds(2).toNanos();
        while (completed.get() < expected && System.nanoTime() < deadline) {
            MockBukkit.getMock().getScheduler().performOneTick();
            Thread.sleep(5);
        }
        assertEquals(expected, completed.get(), "queued module rescans did not complete");
    }

    private RejectingMainScheduler useRejectingMainScheduler() {
        manager.close();
        RejectingMainScheduler scheduler = new RejectingMainScheduler(kernel);
        manager = new ModuleManager(kernel, ignored -> {}, scheduler);
        return scheduler;
    }

    private Object loadLifecycleLock() throws ReflectiveOperationException {
        var field = ModuleManager.class.getDeclaredField("loadLifecycleLock");
        field.setAccessible(true);
        return field.get(manager);
    }

    private GatedExecutorService useGatedDiscoveryExecutor()
        throws ReflectiveOperationException {
        var field = ModuleManager.class.getDeclaredField("async");
        field.setAccessible(true);
        ExecutorService previous = (ExecutorService) field.get(manager);
        previous.shutdownNow();
        GatedExecutorService replacement = new GatedExecutorService();
        field.set(manager, replacement);
        return replacement;
    }

    private void installDiscoveryAdmissionObserver(Runnable observer)
        throws ReflectiveOperationException {
        var field = ModuleManager.class.getDeclaredField("discoveryAdmissionObserver");
        field.setAccessible(true);
        field.set(manager, observer);
    }

    private void installDiscoveryFilesystemObserver(Runnable observer)
        throws ReflectiveOperationException {
        var field = ModuleManager.class.getDeclaredField("discoveryFilesystemObserver");
        field.setAccessible(true);
        field.set(manager, observer);
    }

    private void installDiscoveryFilesystemAdmissionObserver(Runnable observer)
        throws ReflectiveOperationException {
        var field = ModuleManager.class.getDeclaredField(
            "discoveryFilesystemAdmissionObserver");
        field.setAccessible(true);
        field.set(manager, observer);
    }

    private void awaitIgnoringInterrupt(CountDownLatch latch) {
        boolean interrupted = false;
        while (latch.getCount() > 0) {
            try {
                latch.await();
            } catch (InterruptedException ignored) {
                interrupted = true;
            }
        }
        if (interrupted) Thread.currentThread().interrupt();
    }

    private boolean awaitBlocked(Thread thread) throws InterruptedException {
        long deadline = System.nanoTime() + Duration.ofSeconds(2).toNanos();
        while (thread.getState() != Thread.State.BLOCKED
            && thread.isAlive()
            && System.nanoTime() < deadline) {
            Thread.sleep(2);
        }
        return thread.getState() == Thread.State.BLOCKED;
    }

    private void pumpMainThreadUntilSize(List<?> values, int expected)
        throws InterruptedException {
        long deadline = System.nanoTime() + Duration.ofSeconds(2).toNanos();
        while (values.size() < expected && System.nanoTime() < deadline) {
            MockBukkit.getMock().getScheduler().performOneTick();
            Thread.sleep(5);
        }
        assertEquals(expected, values.size(), "module load completions were not delivered");
    }

    private void waitUntil(AtomicBoolean condition) throws InterruptedException {
        long deadline = System.nanoTime() + Duration.ofSeconds(2).toNanos();
        while (!condition.get() && System.nanoTime() < deadline) Thread.sleep(5);
        assertTrue(condition.get(), "asynchronous cleanup was not delivered");
    }

    private void pumpMainThreadUntil(CountDownLatch latch) throws InterruptedException {
        long deadline = System.nanoTime() + Duration.ofSeconds(2).toNanos();
        while (latch.getCount() > 0 && System.nanoTime() < deadline) {
            MockBukkit.getMock().getScheduler().performOneTick();
            Thread.sleep(5);
        }
        assertTrue(latch.getCount() == 0, "provider preparation did not start");
    }

    private void writeModule(
        String filename,
        String id,
        Class<?> mainClass,
        List<String> requiredModules,
        boolean needsDynmap
    ) throws IOException {
        Path modules = kernel.getDataFolder().toPath().resolve("modules");
        Files.createDirectories(modules);
        String provider = needsDynmap ? """
            requires-providers:
              - capability: dynmap.api.v3
                candidates: [dynmap]
                recommended: dynmap
            """ : "";
        String descriptor = """
            id: %s
            name: %s
            version: 1.0.0
            main: %s
            api: 1
            requires-modules: %s
            soft-depends-modules: []
            requires-plugins: []
            soft-depends-plugins: []
            %sprovides: []
            target: %s
            minecraft-versions: ["%s"]
            hot-unload: true
            """.formatted(
                id, id, mainClass.getName(), requiredModules, provider,
                BuildIdentity.target(), BuildIdentity.minecraftVersion());
        try (JarOutputStream jar = new JarOutputStream(Files.newOutputStream(modules.resolve(filename)))) {
            jar.putNextEntry(new JarEntry("theatron-module.yml"));
            jar.write(descriptor.getBytes(StandardCharsets.UTF_8));
            jar.closeEntry();
        }
    }

    public static final class BlockingProbeModule implements TheatronModule {
        static CountDownLatch prepareEntered;
        static CountDownLatch releasePrepare;
        static AtomicReference<Thread> prepareThread;
        static AtomicReference<Thread> verifyThread;
        static AtomicBoolean enabled;
        static AtomicBoolean prepareExited;
        static AtomicBoolean disabled;
        static AtomicBoolean cleanupRaced;
        static AtomicReference<Thread> disableThread;
        static AtomicInteger preparations;
        static AtomicInteger exits;
        static AtomicInteger instances;

        static void reset() {
            prepareEntered = new CountDownLatch(1);
            releasePrepare = new CountDownLatch(1);
            prepareThread = new AtomicReference<>();
            verifyThread = new AtomicReference<>();
            enabled = new AtomicBoolean();
            prepareExited = new AtomicBoolean();
            disabled = new AtomicBoolean();
            cleanupRaced = new AtomicBoolean();
            disableThread = new AtomicReference<>();
            preparations = new AtomicInteger();
            exits = new AtomicInteger();
            instances = new AtomicInteger();
        }

        public BlockingProbeModule() { instances.incrementAndGet(); }

        @Override
        public ProviderProbePlan planProviderProbe(String capability, Plugin selectedProvider) {
            if (!ProviderCapabilities.DYNMAP_API_V3.equals(capability)) {
                throw new IllegalArgumentException("unexpected capability " + capability);
            }
            return ProviderProbePlan.async(() -> {
                preparations.incrementAndGet();
                prepareThread.set(Thread.currentThread());
                prepareEntered.countDown();
                while (releasePrepare.getCount() > 0) {
                    try { releasePrepare.await(); }
                    catch (InterruptedException ignored) { /* deliberately non-cooperative */ }
                }
                prepareExited.set(true);
                exits.incrementAndGet();
                return () -> {
                    verifyThread.set(Thread.currentThread());
                    return ProviderProbeResult.passed();
                };
            });
        }

        @Override public void onEnable() {
            enabled.set(true);
            activationOrder.add("map");
        }

        @Override public void onDisable() {
            cleanupRaced.set(!prepareExited.get());
            disableThread.set(Thread.currentThread());
            disabled.set(true);
        }
    }

    public static final class DependentModule implements TheatronModule {
        static AtomicBoolean enabled;
        static void reset() { enabled = new AtomicBoolean(); }
        @Override public void onEnable() {
            enabled.set(true);
            activationOrder.add("dependent");
        }
    }

    public static final class HealthyModule implements TheatronModule {
        static AtomicBoolean enabled;
        static AtomicBoolean disabled;
        static AtomicReference<Thread> enableThread;
        static AtomicInteger instances;
        static void reset() {
            enabled = new AtomicBoolean();
            disabled = new AtomicBoolean();
            enableThread = new AtomicReference<>();
            instances = new AtomicInteger();
        }
        public HealthyModule() { instances.incrementAndGet(); }
        @Override public void onEnable() {
            enabled.set(true);
            enableThread.set(Thread.currentThread());
        }
        @Override public void onDisable() { disabled.set(true); }
    }

    public static final class RetryProbeModule implements TheatronModule {
        static AtomicBoolean passes;
        static AtomicInteger probes;
        static void reset() {
            passes = new AtomicBoolean();
            probes = new AtomicInteger();
        }
        @Override public ProviderProbeResult probeProvider(
            String capability,
            Plugin selectedProvider
        ) {
            probes.incrementAndGet();
            return passes.get()
                ? ProviderProbeResult.passed()
                : ProviderProbeResult.failed("provider is not ready");
        }
    }

    private static final class RejectingMainScheduler
        implements ModuleManager.MainThreadScheduler {
        private final Plugin owner;
        private final AtomicInteger remainingRejections = new AtomicInteger();
        private volatile CountDownLatch rejected = new CountDownLatch(0);
        private volatile CountDownLatch rejectionPaused = new CountDownLatch(0);
        private volatile CountDownLatch releaseRejection = new CountDownLatch(0);
        private final AtomicReference<Thread> rejector = new AtomicReference<>();

        private RejectingMainScheduler(Plugin owner) { this.owner = owner; }

        private void rejectNext(int count) {
            remainingRejections.set(count);
            rejected = new CountDownLatch(count);
        }

        private boolean awaitRejections() throws InterruptedException {
            return rejected.await(2, TimeUnit.SECONDS);
        }

        private void pauseNextRejection() {
            rejectNext(1);
            rejectionPaused = new CountDownLatch(1);
            releaseRejection = new CountDownLatch(1);
        }

        private boolean awaitPausedRejection() throws InterruptedException {
            return rejectionPaused.await(2, TimeUnit.SECONDS);
        }

        private void releasePausedRejection() {
            releaseRejection.countDown();
        }

        private boolean awaitRejectorBlocked() throws InterruptedException {
            Thread thread = rejector.get();
            if (thread == null) return false;
            long deadline = System.nanoTime() + Duration.ofSeconds(2).toNanos();
            while (thread.getState() != Thread.State.BLOCKED
                && thread.isAlive()
                && System.nanoTime() < deadline) {
                Thread.sleep(2);
            }
            return thread.getState() == Thread.State.BLOCKED;
        }

        @Override
        public void execute(Runnable task) {
            int previous = remainingRejections.getAndUpdate(value -> Math.max(0, value - 1));
            if (previous > 0) {
                rejector.set(Thread.currentThread());
                rejectionPaused.countDown();
                try {
                    if (!releaseRejection.await(2, TimeUnit.SECONDS)) {
                        throw new AssertionError("test did not release rejected scheduler handoff");
                    }
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new AssertionError("rejected scheduler handoff interrupted", interrupted);
                }
                rejected.countDown();
                throw new RejectedExecutionException("test scheduler rejection");
            }
            MockBukkit.getMock().getScheduler().runTask(owner, task);
        }
    }

    private static final class GatedExecutorService extends AbstractExecutorService {
        private final CountDownLatch submissionEntered = new CountDownLatch(1);
        private final CountDownLatch releaseSubmission = new CountDownLatch(1);
        private final AtomicBoolean shutdown = new AtomicBoolean();
        private final AtomicReference<Runnable> queued = new AtomicReference<>();

        private boolean awaitSubmission() throws InterruptedException {
            return submissionEntered.await(2, TimeUnit.SECONDS);
        }

        private void releaseSubmission() {
            releaseSubmission.countDown();
        }

        @Override
        public void shutdown() {
            shutdown.set(true);
        }

        @Override
        public List<Runnable> shutdownNow() {
            shutdown.set(true);
            Runnable pending = queued.getAndSet(null);
            return pending == null ? List.of() : List.of(pending);
        }

        @Override
        public boolean isShutdown() {
            return shutdown.get();
        }

        @Override
        public boolean isTerminated() {
            return shutdown.get() && queued.get() == null;
        }

        @Override
        public boolean awaitTermination(long timeout, TimeUnit unit) {
            return isTerminated();
        }

        @Override
        public void execute(Runnable command) {
            submissionEntered.countDown();
            try {
                if (!releaseSubmission.await(2, TimeUnit.SECONDS)) {
                    throw new AssertionError("test did not release discovery submission");
                }
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new AssertionError("discovery submission interrupted", interrupted);
            }
            if (shutdown.get()) {
                throw new RejectedExecutionException("executor closed during submission");
            }
            queued.set(command);
        }
    }
}
