package com.apeyron.theatron.plugin.runtime;

import java.io.IOException;
import java.util.Optional;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.function.Supplier;

/** Serializes crash-safe Installation Identity enrollment, replacement, recovery and removal. */
public final class InstallationLifecycleCoordinator implements AutoCloseable {
    public interface EnrollmentGateway {
        InstallationEnrollmentAttempt prepare(String token) throws Exception;
        InstallationIdentity enroll(InstallationEnrollmentAttempt attempt) throws Exception;
    }

    public interface RuntimePort {
        void stopLink() throws Exception;
        void clearRuntime() throws Exception;
        void resumeActiveIdentity(Optional<InstallationIdentity> identity) throws Exception;
        void bootReady(Optional<InstallationIdentity> identity) throws Exception;
        void corruptState(IOException error);
    }

    public interface Callbacks {
        void linked(InstallationIdentity identity) throws Exception;
        void unlinked() throws Exception;
        void failed(String message);
    }

    @FunctionalInterface
    public interface RetryScheduler {
        void schedule(Runnable task, long delayTicks);
    }

    private enum Operation { ENROLLMENT, INSTALLATION, UNLINK }

    private final InstallationTransitionJournal journal;
    private final RuntimeIoExecutor runtimeIo;
    private final EnrollmentGateway enrollment;
    private final RuntimePort runtime;
    private final RetryScheduler scheduler;
    private final Supplier<Callbacks> recoveryCallbacks;
    private final ExecutorService operations;

    public InstallationLifecycleCoordinator(
        InstallationTransitionJournal journal,
        RuntimeIoExecutor runtimeIo,
        EnrollmentGateway enrollment,
        RuntimePort runtime,
        RetryScheduler scheduler,
        Supplier<Callbacks> recoveryCallbacks
    ) {
        this(
            journal,
            runtimeIo,
            enrollment,
            runtime,
            scheduler,
            recoveryCallbacks,
            Executors.newSingleThreadExecutor(task -> {
                Thread thread = new Thread(task, "theatron-installation-lifecycle");
                thread.setDaemon(true);
                return thread;
            }));
    }

    InstallationLifecycleCoordinator(
        InstallationTransitionJournal journal,
        RuntimeIoExecutor runtimeIo,
        EnrollmentGateway enrollment,
        RuntimePort runtime,
        RetryScheduler scheduler,
        Supplier<Callbacks> recoveryCallbacks,
        ExecutorService operations
    ) {
        this.journal = journal;
        this.runtimeIo = runtimeIo;
        this.enrollment = enrollment;
        this.runtime = runtime;
        this.scheduler = scheduler;
        this.recoveryCallbacks = recoveryCallbacks;
        this.operations = operations;
    }

    public Optional<InstallationIdentity> active() {
        return journal.active();
    }

    public void link(String token, Callbacks callbacks) {
        execute(() -> linkNow(token, callbacks));
    }

    public void unlink(Callbacks callbacks) {
        execute(() -> unlinkNow(callbacks));
    }

    public void recover() {
        execute(() -> recoverNow(recoveryCallbacks.get()));
    }

    void linkNow(String token, Callbacks callbacks) {
        try {
            InstallationEnrollmentAttempt attempt = enrollment.prepare(token);
            journal.beginEnrollment(attempt);
            completeEnrollment(callbacks);
        } catch (Exception error) {
            handleFailure(Operation.ENROLLMENT, callbacks, error, 20L);
        }
    }

    void unlinkNow(Callbacks callbacks) {
        try {
            runtime.stopLink();
            journal.beginUnlink();
            processPendingUnlink(callbacks);
        } catch (Exception error) {
            InstallationTransitionJournal.RecoveryAction action = recoveryAction();
            callbacks.failed(message("Unlink non completato", error));
            if (action == InstallationTransitionJournal.RecoveryAction.COMPLETE_UNLINK) {
                processPendingUnlink(callbacks);
            } else if (action != null) {
                resumeActive(callbacks, error);
            }
        }
    }

    void recoverNow(Callbacks callbacks) {
        InstallationTransitionJournal.RecoveryAction action = recoveryAction();
        if (action == null) return;
        switch (action) {
            case COMPLETE_UNLINK -> processPendingUnlink(callbacks);
            case COMPLETE_ENROLLMENT -> completeEnrollment(callbacks);
            case INSTALL_PENDING -> processPendingInstallation(callbacks);
            case NONE -> {
                try {
                    runtime.bootReady(journal.active());
                } catch (Exception error) {
                    callbacks.failed(message("Avvio installazione non completato", error));
                }
            }
        }
    }

    private void completeEnrollment(Callbacks callbacks) {
        long delayTicks = 20L;
        try {
            InstallationIdentity identity = enrollment.enroll(journal.pendingEnrollment());
            journal.stageInstallation(identity);
            processPendingInstallation(callbacks);
            return;
        } catch (Exception error) {
            boolean retryable = true;
            if (error instanceof InstallationEnrollmentRejectedException rejected) {
                retryable = rejected.retryable();
                delayTicks = Math.max(20L, (rejected.retryAfterMillis() + 49L) / 50L);
                if (!retryable) {
                    try {
                        journal.rejectEnrollment();
                    } catch (IOException deleteFailure) {
                        error.addSuppressed(deleteFailure);
                    }
                }
            }
            handleFailure(
                retryable ? Operation.ENROLLMENT : Operation.INSTALLATION,
                callbacks,
                error,
                delayTicks);
        }
    }

    private void processPendingInstallation(Callbacks callbacks) {
        try {
            InstallationIdentity identity = journal.pendingInstallation();
            runtimeIo.submitCritical(() -> {
                try {
                    InstallationIdentity previous = journal.active().orElse(null);
                    if (previous == null || !previous.installationId().equals(identity.installationId())) {
                        runtime.stopLink();
                        runtime.clearRuntime();
                    }
                    journal.commitInstallation(identity);
                    callbacks.linked(identity);
                    return null;
                } catch (Exception error) {
                    throw new LifecycleException(error);
                }
            }).get();
        } catch (Exception error) {
            handleFailure(Operation.INSTALLATION, callbacks, unwrap(error), 20L);
        }
    }

    private void processPendingUnlink(Callbacks callbacks) {
        if (recoveryAction() != InstallationTransitionJournal.RecoveryAction.COMPLETE_UNLINK) {
            return;
        }
        try {
            runtimeIo.submitCritical(() -> {
                try {
                    runtime.stopLink();
                    journal.completeUnlinkAfter(runtime::clearRuntime);
                    callbacks.unlinked();
                    return null;
                } catch (Exception error) {
                    throw new LifecycleException(error);
                }
            }).get();
        } catch (Exception error) {
            handleFailure(Operation.UNLINK, callbacks, unwrap(error), 20L);
        }
    }

    private void handleFailure(
        Operation operation,
        Callbacks callbacks,
        Exception error,
        long delayTicks
    ) {
        callbacks.failed(message(operation == Operation.UNLINK
            ? "Unlink non completato"
            : "Link non completato", error));
        InstallationTransitionJournal.RecoveryAction action = recoveryAction();
        if (action == null) return;
        switch (action) {
            case COMPLETE_UNLINK -> schedule(
                InstallationTransitionJournal.RecoveryAction.COMPLETE_UNLINK,
                this::processPendingUnlink,
                delayTicks);
            case INSTALL_PENDING -> schedule(
                InstallationTransitionJournal.RecoveryAction.INSTALL_PENDING,
                this::processPendingInstallation,
                delayTicks);
            case COMPLETE_ENROLLMENT -> {
                if (operation == Operation.ENROLLMENT) {
                    schedule(
                        InstallationTransitionJournal.RecoveryAction.COMPLETE_ENROLLMENT,
                        this::completeEnrollment,
                        delayTicks);
                }
            }
            case NONE -> {
                if (operation != Operation.UNLINK) resumeActive(callbacks, error);
            }
        }
    }

    private void resumeActive(Callbacks callbacks, Exception original) {
        try {
            runtime.resumeActiveIdentity(journal.active());
        } catch (Exception recoveryFailure) {
            original.addSuppressed(recoveryFailure);
            callbacks.failed("Ripristino della connessione fallito: " + recoveryFailure.getMessage());
        }
    }

    private void schedule(
        InstallationTransitionJournal.RecoveryAction expected,
        java.util.function.Consumer<Callbacks> retry,
        long delayTicks
    ) {
        if (operations.isShutdown()) return;
        try {
            scheduler.schedule(() -> execute(() -> {
                if (recoveryAction() == expected) retry.accept(recoveryCallbacks.get());
            }), delayTicks);
        } catch (RuntimeException shuttingDown) {
            // Durable journal state is the retry source after restart.
        }
    }

    private InstallationTransitionJournal.RecoveryAction recoveryAction() {
        try {
            return journal.recoveryAction();
        } catch (IOException error) {
            runtime.corruptState(error);
            return null;
        }
    }

    private void execute(Runnable task) {
        try {
            operations.execute(task);
        } catch (RejectedExecutionException shuttingDown) {
            // Durable journal state is the retry source after restart.
        }
    }

    @Override
    public void close() {
        operations.shutdownNow();
    }

    private static Exception unwrap(Exception error) {
        Throwable current = error;
        if (current instanceof ExecutionException && current.getCause() != null) {
            current = current.getCause();
        }
        if (current instanceof LifecycleException && current.getCause() instanceof Exception cause) {
            return cause;
        }
        if (current instanceof InterruptedException) Thread.currentThread().interrupt();
        return current instanceof Exception exception ? exception : error;
    }

    private static String message(String prefix, Exception error) {
        String detail = error.getMessage();
        return prefix + ": " + (detail == null || detail.isBlank()
            ? error.getClass().getSimpleName()
            : detail);
    }

    private static final class LifecycleException extends RuntimeException {
        private LifecycleException(Exception cause) {
            super(cause);
        }
    }
}
