package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.plugin.link.Frames;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.PublicKey;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.function.Consumer;
import java.util.function.BiFunction;
import java.util.function.BooleanSupplier;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;
import java.util.logging.Level;
import java.util.logging.Logger;

/** Owns the protected local session: restore, download, activation and identity cleanup. */
public final class ProtectedRuntimeSession implements AutoCloseable {
    /** Code admission a verified restore may need before modules prepare (ADR-0121). */
    public interface RestoreAdmission {
        RestoreAdmission NONE = (envelope, owner) -> Optional.empty();
        /** Empty continues the restore; a present result (normally deferred) ends this attempt. */
        Optional<ActivationResult> prepare(OpenedDeploymentEnvelope envelope, BooleanSupplier owner) throws Exception;
        default String restoredLine() { return "Protected runtime restored"; }
        /** Receives the session's way to restore the active deployment again once the code it bound was stopped. */
        default void attach(Runnable restoreAgain) { }
    }

    private final Path directory;
    private final RestoreAdmission restoreAdmission;
    private final RuntimeActivationRetryQueue retries;
    private final Supplier<Optional<InstallationIdentity>> identity;
    private final Supplier<String> engineUrl;
    private final Supplier<Optional<String>> credential;
    private final Supplier<String> rootPublicKeyPem;
    private final HttpClient httpClient;
    private final BiFunction<RuntimeStore, BooleanSupplier, RuntimeActivationCoordinator> coordinatorFactory;
    private final Consumer<String> outbound;
    private final Logger logger;
    private volatile String activeRuntimeDeliveryId;

    public ProtectedRuntimeSession(Path directory, RuntimeIoExecutor runtimeIo,
            Supplier<Optional<InstallationIdentity>> identity, Supplier<String> engineUrl,
            Supplier<Optional<String>> credential, Supplier<String> rootPublicKeyPem, HttpClient httpClient,
            BiFunction<RuntimeStore, BooleanSupplier, RuntimeActivationCoordinator> coordinator, Consumer<String> outbound,
            Logger logger) {
        this(directory, runtimeIo, identity, engineUrl, credential, rootPublicKeyPem, httpClient, coordinator, outbound,
            logger, RestoreAdmission.NONE);
    }

    public ProtectedRuntimeSession(Path directory, RuntimeIoExecutor runtimeIo,
            Supplier<Optional<InstallationIdentity>> identity, Supplier<String> engineUrl,
            Supplier<Optional<String>> credential, Supplier<String> rootPublicKeyPem, HttpClient httpClient,
            BiFunction<RuntimeStore, BooleanSupplier, RuntimeActivationCoordinator> coordinator, Consumer<String> outbound,
            Logger logger, RestoreAdmission restoreAdmission) {
        this.directory = directory;
        this.restoreAdmission = java.util.Objects.requireNonNull(restoreAdmission, "restore admission");
        this.retries = new RuntimeActivationRetryQueue(runtimeIo, failure -> {
            Throwable cause = rootCause(failure);
            String message = cause.getMessage();
            logger.log(Level.WARNING, "[Theatron] Protected runtime attempt failed: "
                + cause.getClass().getSimpleName() + (message == null || message.isBlank() ? "" : ": " + message), cause);
        });
        this.identity = identity;
        this.engineUrl = engineUrl;
        this.credential = credential;
        this.rootPublicKeyPem = rootPublicKeyPem;
        this.httpClient = httpClient;
        this.coordinatorFactory = coordinator;
        this.outbound = outbound;
        this.logger = logger;
        restoreAdmission.attach(this::restoreAgain);
    }

    public void resetActiveDelivery() { activeRuntimeDeliveryId = null; }

    /**
     * Restores the active deployment again in this process after the code its programs were bound to stopped.
     * Until it binds again, a notice for the same delivery is staged anew rather than acknowledged as applied.
     */
    public CompletableFuture<Void> restoreAgain() {
        resetActiveDelivery();
        // Boot recovery of the store already ran; repeating it mid-process could fail a concurrent candidate.
        return observe(retries.restore(owner -> restore(owner, new AtomicBoolean(true))));
    }
    public void cancelPending() { retries.clear(); resetActiveDelivery(); }
    public void retry() { retries.retry(); }
    @Override public void close() { retries.close(); }

    public CompletableFuture<Void> restoreActive() {
        AtomicBoolean recovered = new AtomicBoolean();
        return observe(retries.restore(owner -> restore(owner, recovered)));
    }

    private ActivationResult restore(BooleanSupplier owner, AtomicBoolean recovered) throws Exception {
        InstallationIdentity activeIdentity = identity.get().orElse(null);
        if (activeIdentity == null) return ActivationResult.ok("No linked installation to restore");
        try (RuntimeStore store = RuntimeStore.open(runtimeDatabase())) {
            if (recovered.compareAndSet(false, true)) store.recoverAfterRestart();
            String activeId = store.activeDeploymentId().orElse(null);
            if (activeId == null) return ActivationResult.ok("No active deployment to restore");
            RuntimeDeployment active = store.deployment(activeId).orElseThrow();
            OpenedDeploymentEnvelope envelope = verifier(activeIdentity).open(
                new String(active.envelope(), StandardCharsets.UTF_8),
                InstallationIdentityStore.wrappingPrivateKey(activeIdentity));
            if (!owner.getAsBoolean()) return ActivationResult.failed("superseded", "Runtime restore superseded");
            // Only a deployment verified above may admit code; the admission never widens what it names.
            Optional<ActivationResult> admission = restoreAdmission.prepare(envelope, owner);
            if (admission.isPresent()) return admission.get();
            if (!owner.getAsBoolean()) return ActivationResult.failed("superseded", "Runtime restore superseded");
            ActivationResult restored = coordinatorFactory.apply(store, owner).restoreActive(envelope);
            if (restored.ok()) {
                activeRuntimeDeliveryId = active.deliveryId();
                logger.info("[Theatron] " + restoreAdmission.restoredLine());
            }
            return restored;
        }
    }

    public CompletableFuture<Void> accept(Frames.DeploymentAvailable notice) {
        if (notice == null) return CompletableFuture.completedFuture(null);
        AtomicBoolean staged = new AtomicBoolean();
        return observe(retries.deploy(owner -> activate(notice, owner, staged)));
    }

    private ActivationResult activate(Frames.DeploymentAvailable notice, BooleanSupplier owner,
            AtomicBoolean staged) throws Exception {
        InstallationIdentity activeIdentity = identity.get().orElse(null);
        if (activeIdentity == null) return ActivationResult.failed("server-not-linked", "Server not linked");
        try (RuntimeStore store = RuntimeStore.open(runtimeDatabase())) {
            RuntimeDeployment active = store.activeDeploymentId().isPresent()
                ? store.deployment(store.activeDeploymentId().orElseThrow()).orElse(null) : null;
            if (active != null && active.deliveryId().equals(activeRuntimeDeliveryId)
                    && active.deliveryId().equals(notice.deliveryId())
                    && active.runtimeSnapshotHash().equals(notice.runtimeSnapshotContentHash())) {
                if (!owner.getAsBoolean()) return ActivationResult.failed("superseded", "Runtime activation superseded");
                new DeploymentAckReporter(outbound).applied(active);
                return ActivationResult.ok("Deployment already active");
            }
            SealedDeploymentEnvelopeVerifier verifier = verifier(activeIdentity);
            if (!staged.get()) {
                DeploymentStager stager = new DeploymentStager(engineUrl, credential,
                    InstallationIdentityStore.proofSigner(activeIdentity), verifier,
                    InstallationIdentityStore.wrappingPrivateKey(activeIdentity), store,
                    directory.resolve("staging"), httpClient, outbound);
                DeploymentStagingResult result = stager.stage(notice);
                if (!result.ok()) return ActivationResult.failed("staging-failed", result.message());
                staged.set(true);
            }
            RuntimeDeployment deployment = store.deployment(notice.acquiredDeploymentId()).orElseThrow();
            OpenedDeploymentEnvelope envelope = verifier.open(
                new String(deployment.envelope(), StandardCharsets.UTF_8),
                InstallationIdentityStore.wrappingPrivateKey(activeIdentity));
            if (!owner.getAsBoolean()) return ActivationResult.failed("superseded", "Runtime activation superseded");
            ActivationResult activated = coordinatorFactory.apply(store, owner).activate(notice.acquiredDeploymentId(), envelope);
            if (activated.ok()) {
                activeRuntimeDeliveryId = notice.deliveryId();
                logger.info("[Theatron] Protected runtime activated");
            }
            return activated;
        }
    }

    private CompletableFuture<Void> observe(CompletableFuture<ActivationResult> work) {
        return work.handle((result, error) -> {
            if (error == null && !result.ok()) logger.warning("[Theatron] Protected runtime: " + result.message());
            return null;
        });
    }

    private Path runtimeDatabase() { return directory.resolve("runtime.sqlite"); }

    private SealedDeploymentEnvelopeVerifier verifier(InstallationIdentity activeIdentity) throws DeploymentEnvelopeException {
        return new SealedDeploymentEnvelopeVerifier(activeIdentity.tenantId(), activeIdentity.serverId(),
            activeIdentity.installationId(), activeIdentity.wrappingKeyFingerprint(), productRootPublicKey());
    }

    private PublicKey productRootPublicKey() throws DeploymentEnvelopeException {
        String pem = rootPublicKeyPem.get();
        if (pem == null || pem.isBlank()) {
            throw new DeploymentEnvelopeException("Theatron public key is missing from the plugin.");
        }
        return SealedDeploymentEnvelopeVerifier.importEcdsaPublicKeyPem(pem);
    }

    static Throwable rootCause(Throwable failure) {
        Throwable current = failure;
        while (current instanceof CompletionException && current.getCause() != null && current.getCause() != current) {
            current = current.getCause();
        }
        return current;
    }

    /** Called in the serialized runtime IO lane after distribution/link quiescence. */
    public void clear() throws Exception {
        cancelPending();
        try (RuntimeStore store = openRuntimeForIdentityClear()) {
            ActivationResult cleared = coordinatorFactory.apply(store, () -> true).deactivate(null);
            if (!cleared.ok()) throw new IllegalStateException(cleared.message());
        }
        ProtectedRuntimeWorkspace.delete(directory);
    }

    private RuntimeStore openRuntimeForIdentityClear() throws Exception {
        try {
            return RuntimeStore.open(runtimeDatabase());
        } catch (Exception unreadableRuntime) {
            logger.warning(
                "[Theatron] Previous local runtime is unreadable; it will be removed before changing installation identity.");
            ProtectedRuntimeWorkspace.delete(directory);
            return RuntimeStore.open(runtimeDatabase());
        }
    }

}
