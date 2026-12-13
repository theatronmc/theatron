package com.apeyron.theatron.plugin.runtime;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class InstallationTransitionJournalTest {
    @TempDir Path directory;

    @Test
    void retriesTheSameEnrollmentAttemptAfterRestart() throws Exception {
        InstallationTransitionJournal journal = new InstallationTransitionJournal(directory);
        InstallationEnrollmentAttempt attempt = attempt();
        journal.beginEnrollment(attempt);

        InstallationTransitionJournal restarted = new InstallationTransitionJournal(directory);
        assertEquals(InstallationTransitionJournal.RecoveryAction.COMPLETE_ENROLLMENT, restarted.recoveryAction());
        assertEquals(attempt, restarted.pendingEnrollment());
    }

    @Test
    void corruptPendingEnrollmentFailsClosed() throws Exception {
        Files.writeString(directory.resolve("pending-enrollment.json"), "not-json");

        assertThrows(IOException.class,
            () -> new InstallationTransitionJournal(directory).recoveryAction());
    }

    @Test
    void failedRuntimeClearLeavesUnlinkRecoverableAndIdentityIntact() throws Exception {
        InstallationTransitionJournal journal = new InstallationTransitionJournal(directory);
        InstallationIdentity identity = identity();
        journal.stageInstallation(identity);
        journal.commitInstallation(identity);
        journal.beginUnlink();

        assertThrows(IOException.class, () -> journal.completeUnlinkAfter(() -> {
            throw new IOException("adapter failed");
        }));

        InstallationTransitionJournal restarted = new InstallationTransitionJournal(directory);
        assertEquals(InstallationTransitionJournal.RecoveryAction.COMPLETE_UNLINK, restarted.recoveryAction());
        assertEquals(identity, restarted.active().orElseThrow());

        restarted.completeUnlinkAfter(() -> {});
        assertEquals(InstallationTransitionJournal.RecoveryAction.NONE, restarted.recoveryAction());
        assertEquals(Optional.empty(), restarted.active());
    }

    @Test
    void pendingUnlinkRejectsACompetingRelink() throws Exception {
        InstallationTransitionJournal journal = new InstallationTransitionJournal(directory);
        journal.beginUnlink();

        assertThrows(IOException.class, () -> journal.beginEnrollment(attempt()));
        assertEquals(InstallationTransitionJournal.RecoveryAction.COMPLETE_UNLINK, journal.recoveryAction());
    }

    private static InstallationEnrollmentAttempt attempt() {
        return new InstallationEnrollmentAttempt(
            "request-id", "token", "proof-public", "proof-private",
            "wrapping-public", "wrapping-private");
    }

    @Test
    void renewedServerTokenReplacesOnlyTheTokenItWasRenewedFrom() throws Exception {
        InstallationTransitionJournal journal = new InstallationTransitionJournal(directory);
        InstallationIdentity identity = identity();
        journal.stageInstallation(identity);
        journal.commitInstallation(identity);

        assertEquals(true, journal.replaceActiveServerToken("server-token", "renewed-token"));
        InstallationIdentity renewed = new InstallationTransitionJournal(directory).active().orElseThrow();
        assertEquals("renewed-token", renewed.serverToken());
        assertEquals(identity.installationId(), renewed.installationId());
        assertEquals(identity.proofPrivateKeyPem(), renewed.proofPrivateKeyPem());
        assertEquals(identity.wrappingPrivateKeyPem(), renewed.wrappingPrivateKeyPem());

        // A late renewal of a token that is no longer stored (a re-link happened) changes nothing.
        assertEquals(false, journal.replaceActiveServerToken("server-token", "stale-renewal"));
        assertEquals("renewed-token", journal.active().orElseThrow().serverToken());
    }

    @Test
    void renewalNeverRecreatesAnUnlinkedIdentity() throws Exception {
        InstallationTransitionJournal journal = new InstallationTransitionJournal(directory);

        assertEquals(false, journal.replaceActiveServerToken("server-token", "renewed-token"));
        assertEquals(Optional.empty(), journal.active());
    }

    private static InstallationIdentity identity() {
        return new InstallationIdentity(
            "installation", "tenant", "server", "proof-fingerprint", "wrapping-fingerprint",
            "server-token", "proof-private", "wrapping-private");
    }
}
