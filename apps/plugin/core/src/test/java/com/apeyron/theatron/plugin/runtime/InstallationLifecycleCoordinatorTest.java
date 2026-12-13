package com.apeyron.theatron.plugin.runtime;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.AbstractExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class InstallationLifecycleCoordinatorTest {
    @TempDir Path directory;
    private RuntimeIoExecutor runtimeIo;

    @AfterEach
    void closeRuntimeExecutor() {
        if (runtimeIo != null) runtimeIo.close();
    }

    @Test
    void completesUnlinkImmediatelyWhenBeginFailsAfterDurableMarker() throws Exception {
        InstallationIdentity identity = identity();
        InstallationTransitionJournal initial = new InstallationTransitionJournal(directory);
        initial.stageInstallation(identity);
        initial.commitInstallation(identity);

        AtomicBoolean failOnce = new AtomicBoolean(true);
        InstallationTransitionJournal journal = new InstallationTransitionJournal(directory, step -> {
            if (step == InstallationTransitionJournal.Step.UNLINK_MARKER_SAVED
                && failOnce.getAndSet(false)) {
                throw new IOException("after marker");
            }
        });
        Harness harness = harness(journal, identity);

        harness.coordinator.unlinkNow(harness.callbacks);

        assertEquals(InstallationTransitionJournal.RecoveryAction.NONE, journal.recoveryAction());
        assertEquals(Optional.empty(), journal.active());
        assertEquals(1, harness.unlinked);
        assertEquals(0, harness.resumed);
        assertTrue(harness.stops >= 2);
    }

    @Test
    void schedulesInstallationWhenEnrollmentHandoffFailsAfterPendingSave() throws Exception {
        AtomicBoolean failOnce = new AtomicBoolean(true);
        InstallationTransitionJournal journal = new InstallationTransitionJournal(directory, step -> {
            if (step == InstallationTransitionJournal.Step.PENDING_INSTALLATION_SAVED
                && failOnce.getAndSet(false)) {
                throw new IOException("after pending save");
            }
        });
        Harness harness = harness(journal, identity());

        harness.coordinator.linkNow("token", harness.callbacks);

        assertEquals(InstallationTransitionJournal.RecoveryAction.INSTALL_PENDING, journal.recoveryAction());
        assertEquals(1, harness.scheduled.size());
        harness.scheduled.removeFirst().run();
        assertEquals(InstallationTransitionJournal.RecoveryAction.NONE, journal.recoveryAction());
        assertEquals(Optional.of(identity()), journal.active());
        assertEquals(1, harness.linked);
    }

    @Test
    void retriesCommitWhenActiveSaveReportsFailureBeforePendingDelete() throws Exception {
        AtomicBoolean failOnce = new AtomicBoolean(true);
        InstallationTransitionJournal journal = new InstallationTransitionJournal(directory, step -> {
            if (step == InstallationTransitionJournal.Step.ACTIVE_INSTALLATION_SAVED
                && failOnce.getAndSet(false)) {
                throw new IOException("after active save");
            }
        });
        Harness harness = harness(journal, identity());

        harness.coordinator.linkNow("token", harness.callbacks);

        assertEquals(InstallationTransitionJournal.RecoveryAction.INSTALL_PENDING, journal.recoveryAction());
        assertEquals(Optional.of(identity()), journal.active());
        assertEquals(1, harness.scheduled.size());
        harness.scheduled.removeFirst().run();
        assertEquals(InstallationTransitionJournal.RecoveryAction.NONE, journal.recoveryAction());
        assertEquals(1, harness.linked);
        assertEquals(1, harness.clears);
    }

    @Test
    void staleUnlinkRetryCannotEraseANewerInstallation() throws Exception {
        InstallationIdentity oldIdentity = identity("old");
        InstallationIdentity newIdentity = identity("new");
        InstallationTransitionJournal journal = new InstallationTransitionJournal(directory);
        journal.stageInstallation(oldIdentity);
        journal.commitInstallation(oldIdentity);
        Harness harness = harness(journal, newIdentity);
        harness.failClearOnce = true;

        harness.coordinator.unlinkNow(harness.callbacks);
        assertEquals(InstallationTransitionJournal.RecoveryAction.COMPLETE_UNLINK, journal.recoveryAction());
        assertEquals(1, harness.scheduled.size());

        journal.completeUnlinkAfter(() -> {});
        journal.stageInstallation(newIdentity);
        journal.commitInstallation(newIdentity);
        int stopsBeforeStaleRetry = harness.stops;
        int clearsBeforeStaleRetry = harness.clears;

        harness.scheduled.removeFirst().run();

        assertEquals(Optional.of(newIdentity), journal.active());
        assertEquals(stopsBeforeStaleRetry, harness.stops);
        assertEquals(clearsBeforeStaleRetry, harness.clears);
    }

    @Test
    void staleEnrollmentRetryDoesNotReconnectACompletedInstallation() throws Exception {
        AtomicBoolean failOnce = new AtomicBoolean(true);
        InstallationIdentity identity = identity();
        InstallationTransitionJournal journal = new InstallationTransitionJournal(directory);
        Harness harness = harness(journal, new InstallationLifecycleCoordinator.EnrollmentGateway() {
            @Override
            public InstallationEnrollmentAttempt prepare(String token) {
                return attempt();
            }

            @Override
            public InstallationIdentity enroll(InstallationEnrollmentAttempt attempt) {
                if (failOnce.getAndSet(false)) {
                    throw new InstallationEnrollmentRejectedException("busy", true);
                }
                return identity;
            }
        });

        harness.coordinator.linkNow("token", harness.callbacks);
        assertEquals(InstallationTransitionJournal.RecoveryAction.COMPLETE_ENROLLMENT, journal.recoveryAction());
        assertEquals(1, harness.scheduled.size());
        harness.coordinator.recoverNow(harness.callbacks);
        assertEquals(Optional.of(identity), journal.active());
        int failuresBeforeStaleRetry = harness.failures;

        harness.scheduled.removeFirst().run();

        assertEquals(1, harness.linked);
        assertEquals(0, harness.resumed);
        assertEquals(failuresBeforeStaleRetry, harness.failures);
    }

    @Test
    void staleInstallationRetryDoesNotReconnectACompletedInstallation() throws Exception {
        AtomicBoolean failOnce = new AtomicBoolean(true);
        InstallationTransitionJournal journal = new InstallationTransitionJournal(directory, step -> {
            if (step == InstallationTransitionJournal.Step.PENDING_INSTALLATION_SAVED
                && failOnce.getAndSet(false)) {
                throw new IOException("after pending save");
            }
        });
        Harness harness = harness(journal, identity());

        harness.coordinator.linkNow("token", harness.callbacks);
        assertEquals(InstallationTransitionJournal.RecoveryAction.INSTALL_PENDING, journal.recoveryAction());
        assertEquals(1, harness.scheduled.size());
        harness.coordinator.recoverNow(harness.callbacks);
        int failuresBeforeStaleRetry = harness.failures;

        harness.scheduled.removeFirst().run();

        assertEquals(1, harness.linked);
        assertEquals(0, harness.resumed);
        assertEquals(failuresBeforeStaleRetry, harness.failures);
    }

    private Harness harness(InstallationTransitionJournal journal, InstallationIdentity enrolled) {
        InstallationLifecycleCoordinator.EnrollmentGateway gateway =
            new InstallationLifecycleCoordinator.EnrollmentGateway() {
                @Override
                public InstallationEnrollmentAttempt prepare(String token) {
                    return attempt();
                }

                @Override
                public InstallationIdentity enroll(InstallationEnrollmentAttempt attempt) {
                    return enrolled;
                }
            };
        return harness(journal, gateway);
    }

    private Harness harness(
        InstallationTransitionJournal journal,
        InstallationLifecycleCoordinator.EnrollmentGateway gateway
    ) {
        runtimeIo = new RuntimeIoExecutor("installation-lifecycle-test", 4);
        Harness harness = new Harness();
        harness.coordinator = new InstallationLifecycleCoordinator(
            journal,
            runtimeIo,
            gateway,
            harness,
            (task, delayTicks) -> harness.scheduled.add(task),
            () -> harness.callbacks,
            new DirectExecutorService());
        return harness;
    }

    private static InstallationEnrollmentAttempt attempt() {
        return new InstallationEnrollmentAttempt(
            "request-id", "token", "proof-public", "proof-private",
            "wrapping-public", "wrapping-private");
    }

    private static InstallationIdentity identity() {
        return identity("installation");
    }

    private static InstallationIdentity identity(String id) {
        return new InstallationIdentity(
            id, "tenant", "server", "proof-fingerprint", "wrapping-fingerprint",
            "server-token", "proof-private", "wrapping-private");
    }

    private static final class Harness implements InstallationLifecycleCoordinator.RuntimePort {
        private final List<Runnable> scheduled = new ArrayList<>();
        private int stops;
        private int clears;
        private int resumed;
        private int linked;
        private int unlinked;
        private int failures;
        private boolean failClearOnce;
        private InstallationLifecycleCoordinator coordinator;
        private final InstallationLifecycleCoordinator.Callbacks callbacks =
            new InstallationLifecycleCoordinator.Callbacks() {
                @Override
                public void linked(InstallationIdentity identity) {
                    linked++;
                }

                @Override
                public void unlinked() {
                    unlinked++;
                }

                @Override
                public void failed(String message) {
                    failures++;
                }
            };

        @Override
        public void stopLink() {
            stops++;
        }

        @Override
        public void clearRuntime() throws IOException {
            clears++;
            if (failClearOnce) {
                failClearOnce = false;
                throw new IOException("clear failed");
            }
        }

        @Override
        public void resumeActiveIdentity(Optional<InstallationIdentity> identity) {
            resumed++;
        }

        @Override
        public void bootReady(Optional<InstallationIdentity> identity) {}

        @Override
        public void corruptState(IOException error) {
            throw new AssertionError(error);
        }
    }

    private static final class DirectExecutorService extends AbstractExecutorService {
        private boolean shutdown;

        @Override
        public void shutdown() {
            shutdown = true;
        }

        @Override
        public List<Runnable> shutdownNow() {
            shutdown = true;
            return List.of();
        }

        @Override
        public boolean isShutdown() {
            return shutdown;
        }

        @Override
        public boolean isTerminated() {
            return shutdown;
        }

        @Override
        public boolean awaitTermination(long timeout, TimeUnit unit) {
            return shutdown;
        }

        @Override
        public void execute(Runnable command) {
            if (shutdown) throw new java.util.concurrent.RejectedExecutionException();
            command.run();
        }
    }
}
