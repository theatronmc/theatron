package com.apeyron.theatron.plugin.runtime;

import java.io.IOException;
import java.nio.file.Path;
import java.util.Optional;

/** Crash-safe file journal for installation enrollment, replacement and removal. */
public final class InstallationTransitionJournal {
    public enum RecoveryAction { NONE, COMPLETE_ENROLLMENT, INSTALL_PENDING, COMPLETE_UNLINK }

    enum Step {
        PENDING_INSTALLATION_SAVED,
        UNLINK_MARKER_SAVED,
        PENDING_ENROLLMENT_DELETED_FOR_UNLINK,
        ACTIVE_INSTALLATION_SAVED
    }

    @FunctionalInterface
    interface FaultInjector {
        void after(Step step) throws IOException;
    }

    @FunctionalInterface
    public interface RuntimeClear {
        void run() throws Exception;
    }

    private final InstallationIdentityStore active;
    private final InstallationIdentityStore pending;
    private final InstallationEnrollmentAttemptStore enrollment;
    private final PrivateJsonFile unlinkMarker;
    private final FaultInjector faultInjector;

    public InstallationTransitionJournal(Path dataDirectory) {
        this(dataDirectory, step -> {});
    }

    InstallationTransitionJournal(Path dataDirectory, FaultInjector faultInjector) {
        active = new InstallationIdentityStore(dataDirectory.resolve("installation.json"));
        pending = new InstallationIdentityStore(dataDirectory.resolve("pending-installation.json"));
        enrollment = new InstallationEnrollmentAttemptStore(dataDirectory.resolve("pending-enrollment.json"));
        unlinkMarker = new PrivateJsonFile(dataDirectory.resolve("pending-unlink.json"));
        this.faultInjector = faultInjector;
    }

    public RecoveryAction recoveryAction() throws IOException {
        if (unlinkMarker.exists()) return RecoveryAction.COMPLETE_UNLINK;
        if (pending.exists()) {
            pending.loadRequired();
            return RecoveryAction.INSTALL_PENDING;
        }
        if (enrollment.exists()) {
            enrollment.loadRequired();
            return RecoveryAction.COMPLETE_ENROLLMENT;
        }
        return RecoveryAction.NONE;
    }

    public Optional<InstallationIdentity> active() {
        return active.load();
    }

    public void beginEnrollment(InstallationEnrollmentAttempt attempt) throws IOException {
        RecoveryAction recovery = recoveryAction();
        if (recovery != RecoveryAction.NONE) {
            throw new IOException("Complete the pending installation transition before linking again.");
        }
        enrollment.save(attempt);
    }

    public InstallationEnrollmentAttempt pendingEnrollment() throws IOException {
        return enrollment.loadRequired();
    }

    public void stageInstallation(InstallationIdentity identity) throws IOException {
        if (unlinkMarker.exists()) {
            throw new IOException("Cannot install an identity while unlink is pending.");
        }
        pending.save(identity);
        faultInjector.after(Step.PENDING_INSTALLATION_SAVED);
        enrollment.delete();
    }

    public InstallationIdentity pendingInstallation() throws IOException {
        return pending.loadRequired();
    }

    public synchronized void commitInstallation(InstallationIdentity identity) throws IOException {
        if (unlinkMarker.exists()) {
            throw new IOException("Cannot commit an identity while unlink is pending.");
        }
        active.save(identity);
        faultInjector.after(Step.ACTIVE_INSTALLATION_SAVED);
        pending.delete();
        enrollment.delete();
    }

    /**
     * Stores a renewed server token in the active installation, only while {@code previous} is still
     * the stored one — a renewal that lands after a re-link or unlink must not touch the new identity.
     * The rest of the identity (ids, both private keys) is rewritten unchanged, atomically.
     */
    public synchronized boolean replaceActiveServerToken(String previous, String next) throws IOException {
        if (unlinkMarker.exists()) return false;
        Optional<InstallationIdentity> current = active.load();
        if (current.isEmpty() || !current.get().serverToken().equals(previous)) return false;
        InstallationIdentity identity = current.get();
        active.save(new InstallationIdentity(
            identity.installationId(),
            identity.tenantId(),
            identity.serverId(),
            identity.proofKeyFingerprint(),
            identity.wrappingKeyFingerprint(),
            next,
            identity.proofPrivateKeyPem(),
            identity.wrappingPrivateKeyPem()));
        return true;
    }

    public void rejectEnrollment() throws IOException {
        enrollment.delete();
    }

    public void beginUnlink() throws IOException {
        unlinkMarker.write("{\"v\":1}");
        faultInjector.after(Step.UNLINK_MARKER_SAVED);
        enrollment.delete();
        faultInjector.after(Step.PENDING_ENROLLMENT_DELETED_FOR_UNLINK);
        pending.delete();
    }

    public synchronized void commitUnlink() throws IOException {
        if (!unlinkMarker.exists()) {
            throw new IOException("Cannot commit unlink without a pending unlink marker.");
        }
        active.delete();
        pending.delete();
        enrollment.delete();
        unlinkMarker.delete();
    }

    public void completeUnlinkAfter(RuntimeClear clearRuntime) throws Exception {
        if (!unlinkMarker.exists()) {
            throw new IOException("Cannot clear runtime without a pending unlink marker.");
        }
        clearRuntime.run();
        commitUnlink();
    }
}
