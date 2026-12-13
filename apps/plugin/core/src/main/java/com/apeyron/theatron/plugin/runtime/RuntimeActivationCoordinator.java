package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimePublicationGate;

import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Provider-neutral activation coordinator for protected Runtime Snapshots.
 *
 * <p>{@link #activate} reads plaintext snapshot bytes and updates SQLite, so call it from the
 * runtime-store executor, never from Paper's main thread. Provider mutation inside each prepared
 * module must do its own Paper-main-thread hop when needed; this coordinator owns ordering, status
 * and compensation.
 */
public final class RuntimeActivationCoordinator {

    public static final String BACKUP_STALE_REASON = "deployment-active-backup-stale";
    private static final int BACKUP_REFRESH_ATTEMPTS = 3;
    private static final long BACKUP_RETRY_BASE_MILLIS = 50L;

    private final RuntimeStore store;
    private final RuntimeSnapshotReader reader;
    private final List<RuntimeActivationAdapter> adapters;
    private final RuntimeSnapshotSupportChecker supportChecker;
    private final DeploymentAckReporter ackReporter;
    private final RuntimeAtomicTransition atomicTransition;
    private volatile Logger failureLog;

    public RuntimeActivationCoordinator(
        RuntimeStore store,
        RuntimeSnapshotReader reader,
        List<RuntimeActivationAdapter> adapters
    ) {
        this(store, reader, adapters, RuntimeAtomicTransition.direct(), null);
    }

    public RuntimeActivationCoordinator(
        RuntimeStore store,
        RuntimeSnapshotReader reader,
        List<RuntimeActivationAdapter> adapters,
        Consumer<String> outbound
    ) {
        this(store, reader, adapters, RuntimeAtomicTransition.direct(), outbound);
    }

    public RuntimeActivationCoordinator(
        RuntimeStore store,
        RuntimeSnapshotReader reader,
        List<RuntimeActivationAdapter> adapters,
        RuntimeAtomicTransition atomicTransition,
        Consumer<String> outbound
    ) {
        this(store, reader, adapters, snapshot -> {}, atomicTransition, outbound);
    }

    public RuntimeActivationCoordinator(
        RuntimeStore store,
        RuntimeSnapshotReader reader,
        RuntimeMaterializerRegistryImpl registry
    ) {
        this(store, reader, registry, RuntimeAtomicTransition.direct(), null);
    }

    public RuntimeActivationCoordinator(
        RuntimeStore store,
        RuntimeSnapshotReader reader,
        RuntimeMaterializerRegistryImpl registry,
        Consumer<String> outbound
    ) {
        this(store, reader, registry, RuntimeAtomicTransition.direct(), outbound);
    }

    public RuntimeActivationCoordinator(
        RuntimeStore store,
        RuntimeSnapshotReader reader,
        RuntimeMaterializerRegistryImpl registry,
        RuntimeAtomicTransition atomicTransition,
        Consumer<String> outbound
    ) {
        this(store, reader, registry.activationAdapters(), registry::requireSupportFor,
            atomicTransition, outbound);
    }

    public RuntimeActivationCoordinator(
        RuntimeStore store,
        RuntimeSnapshotReader reader,
        RuntimeMaterializerRegistryImpl registry,
        List<RuntimeActivationAdapter> kernelAdapters,
        RuntimeAtomicTransition atomicTransition,
        Consumer<String> outbound
    ) {
        this(store, reader, combined(registry.activationAdapters(), kernelAdapters),
            registry::requireSupportFor, atomicTransition, outbound);
    }

    private RuntimeActivationCoordinator(
        RuntimeStore store,
        RuntimeSnapshotReader reader,
        List<RuntimeActivationAdapter> adapters,
        RuntimeSnapshotSupportChecker supportChecker,
        RuntimeAtomicTransition atomicTransition,
        Consumer<String> outbound
    ) {
        this.store = store;
        this.reader = reader;
        this.supportChecker = supportChecker;
        this.atomicTransition = java.util.Objects.requireNonNull(atomicTransition, "atomic transition");
        this.ackReporter = outbound == null ? null : new DeploymentAckReporter(outbound);
        HashSet<String> ids = new HashSet<>();
        for (RuntimeActivationAdapter adapter : adapters) {
            if (!ids.add(adapter.id())) throw new IllegalArgumentException("duplicate runtime adapter: " + adapter.id());
        }
        this.adapters = adapters.stream()
            .sorted(Comparator.comparing(RuntimeActivationAdapter::id))
            .toList();
    }

    private static List<RuntimeActivationAdapter> combined(
        List<RuntimeActivationAdapter> moduleAdapters,
        List<RuntimeActivationAdapter> kernelAdapters
    ) {
        ArrayList<RuntimeActivationAdapter> combined = new ArrayList<>(moduleAdapters);
        combined.addAll(kernelAdapters);
        return List.copyOf(combined);
    }

    /**
     * Logs every failed deployment's cause to {@code logger}. The acknowledgement carries only a bounded, operator-facing
     * message, so without this the console never says why a deployment failed.
     */
    public RuntimeActivationCoordinator logFailuresTo(Logger logger) {
        this.failureLog = logger;
        return this;
    }

    public ActivationResult activate(String acquiredDeploymentId, OpenedDeploymentEnvelope envelope) {
        return activate(acquiredDeploymentId, envelope, null);
    }

    public ActivationResult activate(
        String acquiredDeploymentId,
        OpenedDeploymentEnvelope envelope,
        RuntimeSnapshot previousSnapshot
    ) {
        RuntimeThreadGuards.assertNotMainThread("attivazione runtime");
        if (!acquiredDeploymentId.equals(envelope.verified().acquiredDeploymentId())) {
            return ActivationResult.failed(
                "activation-failed",
                "Deployment non applicato durante validazione.");
        }
        return applyStaged(acquiredDeploymentId, envelope, previousSnapshot);
    }

    public ActivationResult restoreActive(OpenedDeploymentEnvelope envelope) {
        return restoreActive(envelope, null);
    }

    public ActivationResult restoreActive(OpenedDeploymentEnvelope envelope, RuntimeSnapshot previousSnapshot) {
        RuntimeThreadGuards.assertNotMainThread("ripristino runtime");
        String acquiredDeploymentId = envelope.verified().acquiredDeploymentId();
        List<PreparedRuntimeModule> compensationEligible = new ArrayList<>();
        List<PreparedRuntimeModule> prepared = new ArrayList<>();
        AtomicReference<CompensationReport> compensated = new AtomicReference<>();
        ActivationPhase phase = new ActivationPhase();
        try {
            if (store.activeDeploymentId().filter(acquiredDeploymentId::equals).isEmpty()) {
                throw new DeploymentEnvelopeException("deployment attivo non corrisponde al runtime locale");
            }
            store.requirePresentationMatches(envelope.verified());
            RuntimeSnapshot snapshot = readSupportedSnapshot(envelope);
            prepare(snapshot, phase, prepared);
            phase.name = "applicazione";
            atomicTransition.execute(
                () -> applyPrepared(prepared, compensationEligible, phase),
                () -> {},
                () -> RuntimePublicationGate.publish(() -> publishPrepared(prepared, phase)),
                () -> awaitDurability(prepared, phase),
                () -> finalizeAndRefresh(prepared, phase),
                () -> compensated.set(compensateAndRefresh(compensationEligible, previousSnapshot)),
                () -> compensated.set(awaitCompensationDurability(compensationEligible, compensated.get())));
            reportApplied(acquiredDeploymentId);
            return ActivationResult.ok("Deployment ripristinato.");
        } catch (Exception | LinkageError e) {
            discardUnapplied(prepared, compensationEligible, e);
            if (canRetryDeferral(e, phase, compensated.get())) return ActivationResult.deferred(e.getMessage());
            // Restored after a restart loaded other code: publishing again resolves it, another restart never does.
            Throwable failure = e instanceof ExtensionCodeMismatchException mismatch ? mismatch.restoring() : e;
            disableFailedActive(acquiredDeploymentId, failure);
            return fail(
                acquiredDeploymentId,
                phase.name,
                phase.currentModuleId,
                failure,
                compensationEligible,
                compensated.get(),
                previousSnapshot);
        }
    }

    /** Clears every published runtime projection before this machine changes installation identity. */
    public ActivationResult deactivate(RuntimeSnapshot previousSnapshot) {
        RuntimeThreadGuards.assertNotMainThread("disattivazione runtime");
        RuntimeSnapshot empty = new RuntimeSnapshot(
            1, List.of(), List.of(), List.of(), "0".repeat(64));
        List<PreparedRuntimeModule> compensationEligible = new ArrayList<>();
        List<PreparedRuntimeModule> prepared = new ArrayList<>();
        AtomicReference<CompensationReport> compensated = new AtomicReference<>();
        ActivationPhase phase = new ActivationPhase();
        try {
            prepare(empty, phase, prepared);
            phase.name = "disattivazione";
            atomicTransition.execute(
                () -> applyPrepared(prepared, compensationEligible, phase),
                () -> {},
                () -> RuntimePublicationGate.publish(() -> publishPrepared(prepared, phase)),
                () -> awaitDurability(prepared, phase),
                () -> finalizeAndRefresh(prepared, phase),
                () -> compensated.set(compensateAndRefresh(compensationEligible, previousSnapshot)),
                () -> compensated.set(awaitCompensationDurability(compensationEligible, compensated.get())));
            return ActivationResult.ok("Runtime disattivato.");
        } catch (Exception failure) {
            discardUnapplied(prepared, compensationEligible, failure);
            CompensationReport compensation = compensated.get() == null
                ? compensate(compensationEligible, previousSnapshot)
                : compensated.get();
            return compensation.complete()
                ? ActivationResult.failed(
                    "runtime-deactivation-failed",
                    "Runtime non disattivato durante " + phase.name + humanModule(phase.currentModuleId) + ".")
                : ActivationResult.failed(
                    "runtime-compensation-failure",
                    "Runtime non disattivato e ripristino incompleto per " + compensation.summary() + ".");
        }
    }

    public ActivationResult rollback(
        String acquiredDeploymentId,
        OpenedDeploymentEnvelope envelope,
        RuntimeSnapshot previousSnapshot
    ) {
        return activate(acquiredDeploymentId, envelope, previousSnapshot);
    }

    private ActivationResult applyStaged(
        String acquiredDeploymentId,
        OpenedDeploymentEnvelope envelope,
        RuntimeSnapshot previousSnapshot
    ) {
        List<PreparedRuntimeModule> compensationEligible = new ArrayList<>();
        List<PreparedRuntimeModule> prepared = new ArrayList<>();
        AtomicReference<CompensationReport> compensated = new AtomicReference<>();
        Optional<String> previousActive = Optional.empty();
        AtomicBoolean pointerCommitted = new AtomicBoolean();
        ActivationPhase phase = new ActivationPhase();
        try {
            store.requirePresentationMatches(envelope.verified());
            RuntimeSnapshot snapshot = readSupportedSnapshot(envelope);
            prepare(snapshot, phase, prepared);
            store.markPrepared(acquiredDeploymentId);
            store.markApplying(acquiredDeploymentId);
            previousActive = store.activeDeploymentId();
            phase.name = "applicazione";
            atomicTransition.execute(
                () -> applyPrepared(prepared, compensationEligible, phase),
                () -> {
                    phase.name = "commit locale";
                    phase.currentModuleId = null;
                    store.activatePointer(acquiredDeploymentId);
                    pointerCommitted.set(true);
                },
                () -> RuntimePublicationGate.publish(() -> publishPrepared(prepared, phase)),
                () -> awaitDurability(prepared, phase),
                () -> finalizeAndRefresh(prepared, phase),
                () -> compensated.set(compensateAndRefresh(compensationEligible, previousSnapshot)),
                () -> compensated.set(awaitCompensationDurability(compensationEligible, compensated.get())));
            boolean backupFresh = refreshBackupWithRetry(store::refreshBackup, BACKUP_RETRY_BASE_MILLIS);
            reportApplied(acquiredDeploymentId);
            return backupFresh
                ? ActivationResult.ok("Deployment attivato.")
                : ActivationResult.activeWarning(
                    BACKUP_STALE_REASON,
                    "Deployment attivato; backup locale non aggiornato dopo tre tentativi.");
        } catch (Exception | LinkageError e) {
            discardUnapplied(prepared, compensationEligible, e);
            if (pointerCommitted.get()) restorePreviousPointer(acquiredDeploymentId, previousActive, e);
            if (canRetryDeferral(e, phase, compensated.get())) {
                if ("preparazione".equals(phase.name)) return ActivationResult.deferred(e.getMessage());
                try {
                    store.deferApplying(acquiredDeploymentId);
                    return ActivationResult.deferred(e.getMessage());
                } catch (SQLException failure) {
                    e.addSuppressed(failure);
                }
            }
            return fail(
                acquiredDeploymentId,
                phase.name,
                phase.currentModuleId,
                e,
                compensationEligible,
                compensated.get(),
                previousSnapshot);
        }
    }

    static boolean refreshBackupWithRetry(BackupRefresh refresh, long baseDelayMillis) {
        for (int attempt = 1; attempt <= BACKUP_REFRESH_ATTEMPTS; attempt++) {
            try {
                refresh.run();
                return true;
            } catch (SQLException ignored) {
                if (attempt == BACKUP_REFRESH_ATTEMPTS) return false;
                try {
                    Thread.sleep(Math.max(0L, baseDelayMillis * attempt));
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    return false;
                }
            }
        }
        return false;
    }

    @FunctionalInterface
    interface BackupRefresh {
        void run() throws SQLException;
    }

    private void publishPrepared(List<PreparedRuntimeModule> prepared, ActivationPhase phase) throws Exception {
        phase.name = "pubblicazione";
        for (PreparedRuntimeModule module : prepared) {
            phase.currentModuleId = module.id();
            module.publish();
        }
    }

    private void awaitDurability(List<PreparedRuntimeModule> prepared, ActivationPhase phase) throws Exception {
        phase.name = "persistenza provider";
        for (PreparedRuntimeModule module : prepared) {
            phase.currentModuleId = module.id();
            module.awaitDurability();
        }
    }

    private CompensationReport awaitCompensationDurability(
        List<PreparedRuntimeModule> prepared,
        CompensationReport current
    ) {
        List<String> failedModuleIds = new ArrayList<>(
            current == null ? List.of() : current.failedModuleIds());
        for (int index = prepared.size() - 1; index >= 0; index--) {
            PreparedRuntimeModule module = prepared.get(index);
            try {
                module.awaitCompensationDurability();
            } catch (Exception | LinkageError failure) {
                if (!failedModuleIds.contains(module.id())) failedModuleIds.add(module.id());
            }
        }
        return new CompensationReport(failedModuleIds);
    }

    private void finalizeAndRefresh(List<PreparedRuntimeModule> prepared, ActivationPhase phase) throws Exception {
        phase.name = "finalizzazione";
        RuntimePublicationGate.publish(() -> {
            for (PreparedRuntimeModule module : prepared) {
                phase.currentModuleId = module.id();
                module.finalizePublication();
            }
        });
        refreshPublished(prepared);
    }

    private void refreshPublished(List<PreparedRuntimeModule> prepared) {
        for (PreparedRuntimeModule module : prepared) {
            try {
                module.afterPublish();
            } catch (Exception | LinkageError ignored) {
                // Publication is authoritative. Renderers retry transient display refreshes on tick.
            }
        }
    }

    private CompensationReport compensateAndRefresh(
        List<PreparedRuntimeModule> compensationEligible,
        RuntimeSnapshot previousSnapshot
    ) throws Exception {
        AtomicReference<CompensationReport> report = new AtomicReference<>();
        RuntimePublicationGate.publish(
            () -> report.set(compensate(compensationEligible, previousSnapshot)));
        refreshPublished(compensationEligible);
        return report.get();
    }

    private void restorePreviousPointer(
        String candidateId,
        Optional<String> previousActive,
        Throwable failure
    ) {
        try {
            store.restorePreviousActivation(candidateId, previousActive);
        } catch (SQLException restoreFailure) {
            failure.addSuppressed(restoreFailure);
        }
    }

    private static boolean canRetryDeferral(Throwable failure, ActivationPhase phase, CompensationReport compensation) {
        // Cleanup failures cannot become a quiet retry; they require the ordinary failure report.
        if (failure.getSuppressed().length != 0) return false;
        if (failure instanceof com.apeyron.theatron.api.runtime.RuntimePreparationDeferredException)
            return "preparazione".equals(phase.name);
        return failure instanceof LocalExtensionsChangedException && compensation != null && compensation.complete();
    }

    private RuntimeSnapshot readSupportedSnapshot(OpenedDeploymentEnvelope envelope)
        throws DeploymentEnvelopeException, UnsupportedRuntimeResourceException {
        RuntimeSnapshot snapshot = reader.read(envelope);
        supportChecker.requireSupportFor(snapshot);
        return snapshot;
    }

    private void prepare(
        RuntimeSnapshot snapshot,
        ActivationPhase phase,
        List<PreparedRuntimeModule> prepared
    ) throws Exception {
        try {
            for (RuntimeActivationAdapter adapter : adapters) {
                phase.currentModuleId = adapter.id();
                prepared.add(adapter.prepare(snapshot));
            }
        } catch (Exception | LinkageError failure) {
            for (int index = prepared.size() - 1; index >= 0; index--) {
                try {
                    prepared.get(index).discard();
                } catch (Exception | LinkageError discardFailure) {
                    failure.addSuppressed(discardFailure);
                }
            }
            prepared.clear();
            throw failure;
        }
    }

    private void discardUnapplied(
        List<PreparedRuntimeModule> prepared,
        List<PreparedRuntimeModule> compensationEligible,
        Throwable failure
    ) {
        for (int index = prepared.size() - 1; index >= 0; index--) {
            PreparedRuntimeModule module = prepared.get(index);
            if (compensationEligible.contains(module)) continue;
            try {
                module.discard();
            } catch (Exception | LinkageError discardFailure) {
                failure.addSuppressed(discardFailure);
            }
        }
    }

    private void disableFailedActive(String acquiredDeploymentId, Throwable failure) {
        try {
            store.disableActiveDeployment(acquiredDeploymentId);
        } catch (SQLException disableFailure) {
            failure.addSuppressed(disableFailure);
        }
    }

    private void applyPrepared(
        List<PreparedRuntimeModule> prepared,
        List<PreparedRuntimeModule> compensationEligible,
        ActivationPhase phase
    ) throws Exception {
        for (PreparedRuntimeModule module : prepared) {
            phase.currentModuleId = module.id();
            compensationEligible.add(module);
            module.apply();
        }
    }

    private ActivationResult fail(
        String acquiredDeploymentId,
        String phase,
        String currentModuleId,
        Throwable error,
        List<PreparedRuntimeModule> compensationEligible,
        CompensationReport alreadyCompensated,
        RuntimeSnapshot previousSnapshot
    ) {
        Logger log = failureLog;
        if (log != null) {
            log.log(Level.WARNING, "[Theatron] Deployment " + acquiredDeploymentId + " failed during " + phase
                + humanModule(currentModuleId), error);
        }
        CompensationReport compensation = alreadyCompensated == null
            ? compensate(compensationEligible, previousSnapshot)
            : alreadyCompensated;
        markFailed(acquiredDeploymentId);
        ActivationResult failure = error instanceof UnsupportedRuntimeResourceException
            ? ActivationResult.failed("unsupported-runtime-resource", error.getMessage())
            : error instanceof InvalidRuntimeResourceException
                ? ActivationResult.failed("invalid-runtime-resource", error.getMessage())
            : error instanceof ExtensionCodeMismatchException
                ? ActivationResult.failed("extension-code-mismatch", error.getMessage())
            : error instanceof RuntimeStoreValidationException
                ? ActivationResult.failed(
                    "runtime-store-invalid",
                    "Runtime protetto disabilitato: proiezione resource pack non valida.")
            : ActivationResult.failed(
                "runtime-failure",
                "Deployment non applicato durante " + phase + humanModule(currentModuleId) + ".");
        ActivationResult failed = compensation.complete()
            ? failure
            : ActivationResult.failed(
                "runtime-compensation-failure",
                failure.message() + " Ripristino incompleto per " + compensation.summary() + ".");
        reportFailure(acquiredDeploymentId, failed);
        return failed;
    }

    private CompensationReport compensate(
        List<PreparedRuntimeModule> compensationEligible,
        RuntimeSnapshot previousSnapshot
    ) {
        List<String> failedModuleIds = new ArrayList<>();
        for (int i = compensationEligible.size() - 1; i >= 0; i--) {
            PreparedRuntimeModule module = compensationEligible.get(i);
            try {
                module.compensate(previousSnapshot);
            } catch (Exception | LinkageError ignored) {
                failedModuleIds.add(module.id());
            }
        }
        return new CompensationReport(failedModuleIds);
    }

    private void markFailed(String acquiredDeploymentId) {
        try {
            store.markFailed(acquiredDeploymentId);
        } catch (SQLException ignored) {
            // The returned failure is already the operator-facing signal.
        }
    }

    private void reportFailure(String acquiredDeploymentId, ActivationResult failed) {
        if (ackReporter == null) return;
        try {
            store.deployment(acquiredDeploymentId)
                .ifPresent(deployment -> ackReporter.failed(deployment, failed.reasonCode(), failed.message()));
        } catch (SQLException | RuntimeException ignored) {
            // Failure acks are best-effort; the local failed state is the source of truth.
        }
    }

    private void reportApplied(String acquiredDeploymentId) {
        if (ackReporter == null) return;
        try {
            store.deployment(acquiredDeploymentId).ifPresent(ackReporter::applied);
        } catch (SQLException | RuntimeException ignored) {
            // Acknowledgement delivery cannot reinterpret a committed local activation.
        }
    }

    private static String humanModule(String moduleId) {
        if (moduleId == null || moduleId.isBlank()) return "";
        return " del modulo " + moduleId;
    }

    @FunctionalInterface
    private interface RuntimeSnapshotSupportChecker {
        void requireSupportFor(RuntimeSnapshot snapshot) throws UnsupportedRuntimeResourceException;
    }

    private static final class ActivationPhase {
        String name = "preparazione";
        String currentModuleId;
    }

    private record CompensationReport(List<String> failedModuleIds) {
        private static final int MAX_REPORTED_MODULES = 8;

        CompensationReport {
            failedModuleIds = List.copyOf(failedModuleIds);
        }

        boolean complete() {
            return failedModuleIds.isEmpty();
        }

        String summary() {
            int displayed = Math.min(failedModuleIds.size(), MAX_REPORTED_MODULES);
            String modules = String.join(", ", failedModuleIds.subList(0, displayed));
            int omitted = failedModuleIds.size() - displayed;
            if (failedModuleIds.size() == 1) return "il modulo " + modules;
            return omitted == 0 ? "i moduli " + modules : "i moduli " + modules + " e altri " + omitted;
        }
    }
}
