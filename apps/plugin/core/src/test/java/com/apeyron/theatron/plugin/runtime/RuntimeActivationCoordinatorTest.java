package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerDescriptor;
import com.apeyron.theatron.api.runtime.RuntimeResourceKind;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.DriverManager;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import com.apeyron.theatron.plugin.link.Frames;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class RuntimeActivationCoordinatorTest {

    private static final String EMPTY_CANONICAL =
        "{\"assets\":[],\"formatVersion\":1,\"requiredCapabilities\":[],\"resources\":[]}";
    private static final String EMPTY_HASH =
        "dacbc4076c6858204a4fa1eaf825f264c1935ffc41322a954f9c507eb86b95a5";
    private static final String NPC_CANONICAL =
        "{\"assets\":[],\"formatVersion\":1,\"requiredCapabilities\":[],\"resources\":[{\"body\":{},\"key\":\"npc:marco\",\"kind\":\"theatron:npc.definition\",\"schemaVersion\":1}]}";
    private static final String SETTINGS_CANONICAL =
        "{\"assets\":[],\"formatVersion\":1,\"requiredCapabilities\":[],\"resources\":[{\"body\":{\"difficulty\":\"lunare\",\"label\":\"Impostazioni\"},\"key\":\"server:settings\",\"kind\":\"server-settings\",\"schemaVersion\":1}]}";

    @TempDir
    Path temp;

    @Test
    void preparesAndAppliesEveryModuleBeforeMovingTheActivePointer() throws Exception {
        List<String> calls = new ArrayList<>();
        List<String> acks = new ArrayList<>();
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("acquired-new"));
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(),
                List.of(adapter("world", calls), adapter("npc", calls)),
                acks::add);

            ActivationResult result = coordinator.activate("acquired-new", opened());

            assertTrue(result.ok(), result.message());
            assertEquals(List.of("prepare:npc", "prepare:world", "apply:npc", "apply:world"), calls);
            assertEquals(java.util.Optional.of("acquired-new"), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.ACTIVE, store.deployment("acquired-new").orElseThrow().status());
            Frames.Frame ack = Frames.parse(acks.get(0));
            assertEquals("deployment.applied", ack.type());
            assertEquals("delivery-acquired-new", ack.payload().get("deliveryId").getAsString());
        }
    }

    @Test
    void finalizationWaitsForEveryDurabilityCheckAndRefreshWaitsForAllFinalizers() throws Exception {
        List<String> calls = new ArrayList<>();
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("finalize.db"))) {
            store.upsertDeployment(deployment("acquired-new"));
            var coordinator = new RuntimeActivationCoordinator(store, new RuntimeSnapshotReader(),
                List.of(finalizing("a", calls, ""), finalizing("b", calls, "")));
            assertTrue(coordinator.activate("acquired-new", opened()).ok());
            assertEquals(List.of("publish:a", "publish:b", "durable:a", "durable:b",
                "finalize:a", "finalize:b", "retire:a", "retire:b"), calls);
        }
    }

    @Test
    void durabilityAndFinalizationFailuresRetainPriorOwnershipAndRestorePointer() throws Exception {
        for (String failure : List.of("durability", "finalize")) {
            List<String> calls = new ArrayList<>(); List<String> acks = new ArrayList<>();
            try (RuntimeStore store = RuntimeStore.open(temp.resolve(failure + ".db"))) {
                store.upsertDeployment(deployment("acquired-old")); store.activate("acquired-old");
                store.upsertDeployment(deployment("acquired-new"));
                var coordinator = new RuntimeActivationCoordinator(store, new RuntimeSnapshotReader(),
                    List.of(finalizing("a", calls, ""), finalizing("b", calls, failure)), acks::add);
                var result = coordinator.activate("acquired-new", opened(), previousSnapshot());
                assertEquals(false, result.ok());
                assertEquals(Optional.of("acquired-old"), store.activeDeploymentId());
                assertTrue(calls.contains("compensate:a") && calls.contains("compensate:b"));
                assertTrue(calls.stream().noneMatch(call -> call.startsWith("retire:")));
                if (failure.equals("durability")) assertTrue(calls.stream().noneMatch(call -> call.startsWith("finalize:")));
                for (String ack : acks) assertEquals(false, Frames.parse(ack).type().equals("deployment.applied"));
            }
        }
    }

    @Test
    void aFinalizationDeferralRollsBackAndCanRetryTheSameCandidate() throws Exception {
        List<String> calls = new ArrayList<>();
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("finalize-deferred.db"))) {
            store.upsertDeployment(deployment("acquired-old"));
            store.activate("acquired-old");
            store.upsertDeployment(deployment("acquired-new"));
            var coordinator = new RuntimeActivationCoordinator(store, new RuntimeSnapshotReader(),
                List.of(finalizing("graphs", calls, "deferred")));
            var result = coordinator.activate("acquired-new", opened(), previousSnapshot());
            assertEquals(ActivationStatus.DEFERRED, result.status());
            assertEquals(Optional.of("acquired-old"), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.STAGED, store.deployment("acquired-new").orElseThrow().status());
            assertTrue(calls.contains("compensate:graphs"));

            var retried = new RuntimeActivationCoordinator(store, new RuntimeSnapshotReader(), List.of(finalizing("graphs", calls, "")));
            assertTrue(retried.activate("acquired-new", opened(), previousSnapshot()).ok());
            assertEquals(Optional.of("acquired-new"), store.activeDeploymentId());
        }
    }

    private static RuntimeActivationAdapter finalizing(String id, List<String> calls, String failure) {
        return new RuntimeActivationAdapter() {
            @Override public String id() { return id; }
            @Override public PreparedRuntimeModule prepare(RuntimeSnapshot snapshot) {
                return new PreparedRuntimeModule() {
                    private boolean finalized;
                    @Override public String id() { return id; }
                    @Override public void apply() {}
                    @Override public void publish() { calls.add("publish:" + id); }
                    @Override public void awaitDurability() {
                        calls.add("durable:" + id);
                        if (failure.equals("durability")) throw new IllegalStateException("durability failed");
                    }
                    @Override public void finalizePublication() throws Exception {
                        calls.add("finalize:" + id); finalized = true;
                        if (failure.equals("finalize")) throw new IllegalStateException("finalization failed");
                        if (failure.equals("deferred")) throw new LocalExtensionsChangedException();
                    }
                    @Override public void afterPublish() { if (finalized) calls.add("retire:" + id); }
                    @Override public void compensate(RuntimeSnapshot previous) { finalized = false; calls.add("compensate:" + id); }
                };
            }
        };
    }

    @Test
    void appliedAckFailureCannotRollbackACommittedLocalActivation() throws Exception {
        List<String> calls = new ArrayList<>();
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("acquired-new"));
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(),
                List.of(adapter("hud", calls)),
                ignored -> { throw new IllegalStateException("Engine unavailable"); });

            ActivationResult result = coordinator.activate("acquired-new", opened());

            assertTrue(result.ok(), result.message());
            assertEquals(java.util.Optional.of("acquired-new"), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.ACTIVE,
                store.deployment("acquired-new").orElseThrow().status());
        }
    }

    @Test
    void registryBackedActivationAppliesOnlyRegisteredResourceMaterializers() throws Exception {
        List<String> calls = new ArrayList<>();
        RuntimeMaterializerRegistryImpl registry = new RuntimeMaterializerRegistryImpl();
        registry.register("npc-module", materializer("npc", "theatron:npc.definition", 1, calls));
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("acquired-new", sha256Hex(NPC_CANONICAL)));
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(),
                registry);

            ActivationResult result = coordinator.activate(
                "acquired-new",
                opened("acquired-new", NPC_CANONICAL));

            assertTrue(result.ok(), result.message());
            assertEquals(List.of("prepare:npc:1", "apply:npc"), calls);
            assertEquals(java.util.Optional.of("acquired-new"), store.activeDeploymentId());
        }
    }

    @Test
    void unsupportedResourceKindFailsWithAHumanMessageBeforeProvidersRun() throws Exception {
        List<String> acks = new ArrayList<>();
        RuntimeMaterializerRegistryImpl registry = new RuntimeMaterializerRegistryImpl();
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("acquired-new", sha256Hex(NPC_CANONICAL)));
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(),
                registry,
                acks::add);

            ActivationResult result = coordinator.activate(
                "acquired-new",
                opened("acquired-new", NPC_CANONICAL));

            assertTrue(!result.ok());
            assertEquals("unsupported-runtime-resource", result.reasonCode());
            assertEquals("Risorsa non supportata: npc:marco (theatron:npc.definition v1).", result.message());
            assertEquals(java.util.Optional.empty(), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.FAILED, store.deployment("acquired-new").orElseThrow().status());
            Frames.Frame ack = Frames.parse(acks.get(0));
            assertEquals("deployment.failed", ack.type());
            assertEquals("unsupported-runtime-resource", ack.payload().get("reasonCode").getAsString());
            assertEquals("Risorsa non supportata: npc:marco (theatron:npc.definition v1).",
                ack.payload().get("message").getAsString());
        }
    }

    @Test
    void invalidRuntimeResourceKeepsTheMaterializerMessageInTheFailureAck() throws Exception {
        List<String> acks = new ArrayList<>();
        RuntimeMaterializerRegistryImpl registry = new RuntimeMaterializerRegistryImpl();
        registry.register("rules-module", invalidMaterializer());
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("acquired-new", sha256Hex(SETTINGS_CANONICAL)));
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(),
                registry,
                acks::add);

            ActivationResult result = coordinator.activate(
                "acquired-new",
                opened("acquired-new", SETTINGS_CANONICAL));

            assertTrue(!result.ok());
            assertEquals("invalid-runtime-resource", result.reasonCode());
            assertEquals("La risorsa \"Impostazioni\" ha un valore non valido per difficulty.", result.message());
            Frames.Frame ack = Frames.parse(acks.get(0));
            assertEquals("deployment.failed", ack.type());
            assertEquals("invalid-runtime-resource", ack.payload().get("reasonCode").getAsString());
            assertEquals("La risorsa \"Impostazioni\" ha un valore non valido per difficulty.",
                ack.payload().get("message").getAsString());
        }
    }

    @Test
    void restartOfflineRestoresTheActiveDeploymentThroughTheActivationPath() throws Exception {
        List<String> calls = new ArrayList<>();
        List<String> acks = new ArrayList<>();
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("acquired-new"));
            store.activate("acquired-new");
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(),
                List.of(adapter("npc", calls)),
                acks::add);

            ActivationResult result = coordinator.restoreActive(opened(), previousSnapshot());

            assertTrue(result.ok(), result.message());
            assertEquals(List.of("prepare:npc", "apply:npc"), calls);
            assertEquals(java.util.Optional.of("acquired-new"), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.ACTIVE, store.deployment("acquired-new").orElseThrow().status());
            Frames.Frame ack = Frames.parse(acks.get(0));
            assertEquals("deployment.applied", ack.type());
        }
    }

    @Test
    void failedRestartRestoreClearsTheUnmaterializableActivePointerAndBackup() throws Exception {
        Path database = temp.resolve("runtime.db");
        List<String> calls = new ArrayList<>();
        try (RuntimeStore store = RuntimeStore.open(database)) {
            store.upsertDeployment(deployment("acquired-new"));
            store.activate("acquired-new");
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(),
                List.of(failingApply("hud", calls)));

            ActivationResult result = coordinator.restoreActive(opened());

            assertTrue(!result.ok());
            assertEquals(java.util.Optional.empty(), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.FAILED,
                store.deployment("acquired-new").orElseThrow().status());
        }
        try (RuntimeStore backup = RuntimeStore.open(temp.resolve("runtime.db.bak"))) {
            assertEquals(java.util.Optional.empty(), backup.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.FAILED,
                backup.deployment("acquired-new").orElseThrow().status());
        }
    }

    @Test
    void rollbackUsesTheExactRequestedDeploymentIdBeforeMovingThePointer() throws Exception {
        List<String> calls = new ArrayList<>();
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("acquired-old"));
            store.activate("acquired-old");
            store.upsertDeployment(deployment("acquired-new"));
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(),
                List.of(adapter("npc", calls)));

            ActivationResult activateNew = coordinator.activate("acquired-new", opened());
            assertTrue(activateNew.ok(), activateNew.message());

            ActivationResult wrongRollback = coordinator.rollback("acquired-old", opened(), previousSnapshot());
            assertTrue(!wrongRollback.ok());
            assertEquals(java.util.Optional.of("acquired-new"), store.activeDeploymentId());

            ActivationResult rollback = coordinator.rollback(
                "acquired-old",
                opened("acquired-old", EMPTY_CANONICAL),
                previousSnapshot());

            assertTrue(rollback.ok(), rollback.message());
            assertEquals(List.of(
                "prepare:npc",
                "apply:npc",
                "prepare:npc",
                "apply:npc"), calls);
            assertEquals(java.util.Optional.of("acquired-old"), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.ACTIVE, store.deployment("acquired-old").orElseThrow().status());
            assertEquals(RuntimeDeploymentStatus.STAGED, store.deployment("acquired-new").orElseThrow().status());
        }
    }

    @Test
    void prepareFailureDoesNotApplyOrMoveTheActivePointer() throws Exception {
        List<String> calls = new ArrayList<>();
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("acquired-old"));
            store.activate("acquired-old");
            store.upsertDeployment(deployment("acquired-new"));
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(),
                List.of(failingPrepare("npc", calls), adapter("world", calls)));

            ActivationResult result = coordinator.activate("acquired-new", opened(), previousSnapshot());

            assertTrue(!result.ok());
            assertEquals(List.of("prepare:npc"), calls);
            assertEquals(java.util.Optional.of("acquired-old"), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.FAILED, store.deployment("acquired-new").orElseThrow().status());
        }
    }

    @Test
    void providerLinkageFailureDoesNotMoveTheActivePointer() throws Exception {
        List<String> calls = new ArrayList<>();
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("acquired-old"));
            store.activate("acquired-old");
            store.upsertDeployment(deployment("acquired-new"));
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(),
                List.of(new RuntimeActivationAdapter() {
                    @Override public String id() { return "regions"; }
                    @Override public PreparedRuntimeModule prepare(RuntimeSnapshot snapshot) {
                        calls.add("prepare:regions");
                        throw new NoSuchMethodError("WorldEdit API changed");
                    }
                }));

            ActivationResult result = coordinator.activate("acquired-new", opened(), previousSnapshot());

            assertTrue(!result.ok());
            assertEquals(List.of("prepare:regions"), calls);
            assertEquals(Optional.of("acquired-old"), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.FAILED,
                store.deployment("acquired-new").orElseThrow().status());
        }
    }

    @Test
    void laterPrepareFailureDiscardsEarlierPreparedOwnershipInReverse() throws Exception {
        List<String> calls = new ArrayList<>();
        RuntimeActivationAdapter owned = new RuntimeActivationAdapter() {
            @Override public String id() { return "a"; }

            @Override public PreparedRuntimeModule prepare(RuntimeSnapshot snapshot) {
                calls.add("prepare:a");
                return new PreparedRuntimeModule() {
                    @Override public String id() { return "a"; }
                    @Override public void apply() { calls.add("apply:a"); }
                    @Override public void publish() {}
                    @Override public void compensate(RuntimeSnapshot previous) { calls.add("compensate:a"); }
                    @Override public void discard() { calls.add("discard:a"); }
                };
            }
        };
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("acquired-new"));
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(),
                List.of(failingPrepare("b", calls), owned));

            ActivationResult result = coordinator.activate("acquired-new", opened());

            assertTrue(!result.ok());
            assertEquals(List.of("prepare:a", "prepare:b", "discard:a"), calls);
            assertEquals(java.util.Optional.empty(), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.FAILED,
                store.deployment("acquired-new").orElseThrow().status());
        }
    }

    @Test
    void applyFailureCompensatesAlreadyTouchedModulesAndKeepsTheOldActiveDeployment() throws Exception {
        List<String> calls = new ArrayList<>();
        List<String> acks = new ArrayList<>();
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("acquired-old"));
            store.activate("acquired-old");
            store.upsertDeployment(deployment("acquired-new"));
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(),
                List.of(adapter("npc", calls), failingApply("world", calls)),
                acks::add);

            ActivationResult result = coordinator.activate("acquired-new", opened(), previousSnapshot());

            assertTrue(!result.ok());
            assertEquals(List.of(
                "prepare:npc",
                "prepare:world",
                "apply:npc",
                "apply:world",
                "compensate:world:previous",
                "compensate:npc:previous"), calls);
            assertEquals(java.util.Optional.of("acquired-old"), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.FAILED, store.deployment("acquired-new").orElseThrow().status());
            assertEquals(RuntimeDeploymentStatus.ACTIVE, store.deployment("acquired-old").orElseThrow().status());
            try (RuntimeStore backup = RuntimeStore.open(store.backupFile())) {
                assertEquals(java.util.Optional.of("acquired-old"), backup.activeDeploymentId());
            }
            Frames.Frame ack = Frames.parse(acks.get(0));
            assertEquals("deployment.failed", ack.type());
            assertEquals("runtime-failure", ack.payload().get("reasonCode").getAsString());
            assertEquals("Deployment non applicato durante applicazione del modulo world.",
                ack.payload().get("message").getAsString());
        }
    }

    @Test
    void firstParticipantThatThrowsAfterMutationIsCompensated() throws Exception {
        List<String> calls = new ArrayList<>();
        List<String> visibleRuntime = new ArrayList<>(List.of("old"));
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("acquired-old"));
            store.activate("acquired-old");
            store.upsertDeployment(deployment("acquired-new"));
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(),
                List.of(partiallyMutatingApply("npc", calls, visibleRuntime), adapter("world", calls)));

            ActivationResult result = coordinator.activate("acquired-new", opened(), previousSnapshot());

            assertTrue(!result.ok());
            assertEquals(List.of(
                "prepare:npc",
                "prepare:world",
                "apply:npc",
                "compensate:npc:previous"), calls);
            assertEquals(List.of("old"), visibleRuntime);
            assertEquals(java.util.Optional.of("acquired-old"), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.FAILED, store.deployment("acquired-new").orElseThrow().status());
        }
    }

    @Test
    void compensationFailuresAreAggregatedWithoutSkippingEarlierParticipants() throws Exception {
        List<String> calls = new ArrayList<>();
        List<String> acks = new ArrayList<>();
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("acquired-old"));
            store.activate("acquired-old");
            store.upsertDeployment(deployment("acquired-new"));
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(),
                List.of(
                    adapter("a", calls),
                    failingCompensation("b", calls),
                    failingApplyAndCompensation("c", calls)),
                acks::add);

            ActivationResult result = coordinator.activate("acquired-new", opened(), previousSnapshot());

            assertTrue(!result.ok());
            assertEquals("runtime-compensation-failure", result.reasonCode());
            assertTrue(result.message().contains("c, b"), result.message());
            assertEquals(List.of(
                "prepare:a",
                "prepare:b",
                "prepare:c",
                "apply:a",
                "apply:b",
                "apply:c",
                "compensate:c:previous",
                "compensate:b:previous",
                "compensate:a:previous"), calls);
            assertEquals(java.util.Optional.of("acquired-old"), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.FAILED, store.deployment("acquired-new").orElseThrow().status());
            Frames.Frame ack = Frames.parse(acks.get(0));
            assertEquals("runtime-compensation-failure", ack.payload().get("reasonCode").getAsString());
            assertTrue(ack.payload().get("message").getAsString().contains("c, b"));
        }
    }

    @Test
    void compensationDurabilityFailureIsReportedDistinctlyWithoutReplacingTheOriginalPhase() throws Exception {
        List<String> calls = new ArrayList<>();
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("acquired-old"));
            store.activate("acquired-old");
            store.upsertDeployment(deployment("acquired-new"));
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store, new RuntimeSnapshotReader(), List.of(new RuntimeActivationAdapter() {
                    @Override public String id() { return "world"; }
                    @Override public PreparedRuntimeModule prepare(RuntimeSnapshot snapshot) {
                        return new PreparedRuntimeModule() {
                            @Override public String id() { return "world"; }
                            @Override public void apply() { throw new IllegalStateException("apply failed"); }
                            @Override public void publish() {}
                            @Override public void compensate(RuntimeSnapshot previous) { calls.add("compensate:world"); }
                            @Override public void awaitCompensationDurability() {
                                calls.add("persist-compensation:world");
                                throw new IllegalStateException("save failed");
                            }
                        };
                    }
                }));

            ActivationResult result = coordinator.activate("acquired-new", opened(), previousSnapshot());

            assertEquals("runtime-compensation-failure", result.reasonCode());
            assertTrue(result.message().contains("applicazione del modulo world"), result.message());
            assertTrue(result.message().contains("il modulo world"), result.message());
            assertEquals(List.of("compensate:world", "persist-compensation:world"), calls);
        }
    }

    @Test
    void failedCandidateCanBeRestagedAndRetriedFromTheLastGoodRuntime() throws Exception {
        List<String> calls = new ArrayList<>();
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("acquired-old"));
            store.activate("acquired-old");
            store.upsertDeployment(deployment("acquired-new"));
            RuntimeActivationCoordinator failing = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(),
                List.of(adapter("npc", calls), failingApply("world", calls)));

            ActivationResult firstAttempt = failing.activate("acquired-new", opened(), previousSnapshot());
            assertTrue(!firstAttempt.ok());
            assertEquals(java.util.Optional.of("acquired-old"), store.activeDeploymentId());

            store.upsertDeployment(deployment("acquired-new"));
            RuntimeActivationCoordinator retry = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(),
                List.of(adapter("npc", calls), adapter("world", calls)));

            ActivationResult secondAttempt = retry.activate("acquired-new", opened(), previousSnapshot());

            assertTrue(secondAttempt.ok(), secondAttempt.message());
            assertEquals(java.util.Optional.of("acquired-new"), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.ACTIVE, store.deployment("acquired-new").orElseThrow().status());
            assertEquals(RuntimeDeploymentStatus.STAGED, store.deployment("acquired-old").orElseThrow().status());
        }
    }

    @Test
    void postPublicationBackupFailureKeepsTheCommittedCandidateActiveWithAWarning() throws Exception {
        List<String> calls = new ArrayList<>();
        List<String> visibleRuntime = new ArrayList<>(List.of("old"));
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("acquired-old"));
            store.activate("acquired-old");
            store.upsertDeployment(deployment("acquired-new"));
            Files.delete(store.backupFile());
            Files.createDirectory(store.backupFile());
            Files.write(store.backupFile().resolve("blocks-replacement"), new byte[] {1});
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(),
                List.of(visibleAdapter("hud", calls, visibleRuntime)));

            ActivationResult result = coordinator.activate("acquired-new", opened(), previousSnapshot());

            assertTrue(result.ok());
            assertEquals(RuntimeActivationCoordinator.BACKUP_STALE_REASON, result.reasonCode());
            assertEquals("Deployment attivato; backup locale non aggiornato dopo tre tentativi.", result.message());
            assertEquals(List.of("prepare:hud", "apply:hud", "publish:hud"), calls);
            assertEquals(List.of("candidate"), visibleRuntime);
            assertEquals(java.util.Optional.of("acquired-new"), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.STAGED,
                store.deployment("acquired-old").orElseThrow().status());
            assertEquals(RuntimeDeploymentStatus.ACTIVE,
                store.deployment("acquired-new").orElseThrow().status());
        }
    }

    @Test
    void backupRefreshRetriesTransientFailuresWithoutRepublishingRuntime() {
        java.util.concurrent.atomic.AtomicInteger attempts = new java.util.concurrent.atomic.AtomicInteger();

        boolean refreshed = RuntimeActivationCoordinator.refreshBackupWithRetry(() -> {
            if (attempts.incrementAndGet() < 3) throw new java.sql.SQLException("transient");
        }, 0L);

        assertTrue(refreshed);
        assertEquals(3, attempts.get());
    }

    @Test
    void restartAfterFailedActivationRestoresThePreviousActiveDeployment() throws Exception {
        List<String> calls = new ArrayList<>();
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("acquired-old"));
            store.activate("acquired-old");
            store.upsertDeployment(deployment("acquired-new"));
            RuntimeActivationCoordinator failing = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(),
                List.of(adapter("npc", calls), failingApply("world", calls)));

            ActivationResult failed = failing.activate("acquired-new", opened(), previousSnapshot());
            assertTrue(!failed.ok());

            RuntimeActivationCoordinator restart = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(),
                List.of(adapter("npc", calls)));
            ActivationResult restored = restart.restoreActive(opened("acquired-old", EMPTY_CANONICAL));

            assertTrue(restored.ok(), restored.message());
            assertEquals(java.util.Optional.of("acquired-old"), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.ACTIVE, store.deployment("acquired-old").orElseThrow().status());
        }
    }

    @Test
    void refusesToActivateAnEnvelopeForAnotherCandidate() throws Exception {
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("acquired-new"));
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store, new RuntimeSnapshotReader(), List.of());

            ActivationResult result = coordinator.activate("acquired-other", opened());

            assertTrue(!result.ok());
            assertEquals(java.util.Optional.empty(), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.STAGED, store.deployment("acquired-new").orElseThrow().status());
        }
    }

    @Test
    void rejectsCorruptPresentationBeforePreparingRuntimeModulesOnRestore() throws Exception {
        Path database = temp.resolve("corrupt-presentation-restore.db");
        RuntimeMaterializationContext context = RuntimeMaterializationContext.verified(
            "acquired-new", EMPTY_HASH, "paper-1.21.4", "1".repeat(64), null);
        OpenedDeploymentEnvelope envelope = new OpenedDeploymentEnvelope(
            new VerifiedDeploymentEnvelope(
                "runtime-snapshot", "tenant", "server", "installation", "acquired-new",
                EMPTY_HASH, EMPTY_CANONICAL.length(), new byte[] {1}, List.of(), Optional.of(context)),
            EMPTY_CANONICAL.getBytes(StandardCharsets.UTF_8));
        List<String> calls = new ArrayList<>();
        try (RuntimeStore store = RuntimeStore.open(database)) {
            store.stageDeployment(deployment("acquired-new"), List.of(),
                Optional.of(RuntimePresentation.from(context)));
            store.activate("acquired-new");
            try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
                 var statement = connection.prepareStatement(
                     "DELETE FROM deployment_presentations WHERE acquired_deployment_id = ?")) {
                statement.setString(1, "acquired-new");
                statement.executeUpdate();
            }

            ActivationResult result = new RuntimeActivationCoordinator(
                store, new RuntimeSnapshotReader("paper-1.21.4"), List.of(adapter("content", calls)))
                .restoreActive(envelope);

            assertTrue(!result.ok());
            assertEquals("runtime-store-invalid", result.reasonCode());
            assertEquals(List.of(), calls);
            assertEquals(Optional.empty(), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.FAILED,
                store.deployment("acquired-new").orElseThrow().status());
        }
    }

    @Test
    void refusesToRedriveACandidateThatIsNotStaged() throws Exception {
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("acquired-new"));
            store.markPrepared("acquired-new");
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store, new RuntimeSnapshotReader(), List.of());

            ActivationResult result = coordinator.activate("acquired-new", opened());

            assertTrue(!result.ok());
            assertEquals(RuntimeDeploymentStatus.FAILED, store.deployment("acquired-new").orElseThrow().status());
        }
    }

    @Test
    void refusesDuplicateAdapterIds() throws Exception {
        List<String> calls = new ArrayList<>();
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            IllegalArgumentException error = org.junit.jupiter.api.Assertions.assertThrows(
                IllegalArgumentException.class,
                () -> new RuntimeActivationCoordinator(
                    store,
                    new RuntimeSnapshotReader(),
                    List.of(adapter("npc", calls), adapter("npc", calls))));

            assertEquals("duplicate runtime adapter: npc", error.getMessage());
        }
    }

    @Test
    void deactivationPublishesAnEmptySnapshotWithoutChangingTheStore() throws Exception {
        List<String> calls = new ArrayList<>();
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store, new RuntimeSnapshotReader(), List.of(new RuntimeActivationAdapter() {
                    @Override public String id() { return "content"; }

                    @Override
                    public PreparedRuntimeModule prepare(RuntimeSnapshot snapshot) {
                        assertEquals(List.of(), snapshot.resources());
                        assertTrue(snapshot.materializationContext().isLocal());
                        calls.add("prepare");
                        return prepared("content", calls, false);
                    }
                }));

            ActivationResult result = coordinator.deactivate(previousSnapshot());

            assertTrue(result.ok(), result.message());
            assertEquals(List.of("prepare", "apply:content"), calls);
            assertEquals(Optional.empty(), store.activeDeploymentId());
        }
    }

    private static RuntimeActivationAdapter adapter(String id, List<String> calls) {
        return new RuntimeActivationAdapter() {
            @Override public String id() { return id; }

            @Override public PreparedRuntimeModule prepare(RuntimeSnapshot snapshot) {
                calls.add("prepare:" + id);
                return prepared(id, calls, false);
            }
        };
    }

    private static RuntimeActivationAdapter failingPrepare(String id, List<String> calls) {
        return new RuntimeActivationAdapter() {
            @Override public String id() { return id; }

            @Override public PreparedRuntimeModule prepare(RuntimeSnapshot snapshot) {
                calls.add("prepare:" + id);
                throw new IllegalStateException(id + " non pronto");
            }
        };
    }

    private static RuntimeActivationAdapter failingApply(String id, List<String> calls) {
        return adapter(id, calls, true, false);
    }

    private static RuntimeActivationAdapter partiallyMutatingApply(
        String id,
        List<String> calls,
        List<String> visibleRuntime
    ) {
        return new RuntimeActivationAdapter() {
            @Override public String id() { return id; }

            @Override public PreparedRuntimeModule prepare(RuntimeSnapshot snapshot) {
                calls.add("prepare:" + id);
                return new PreparedRuntimeModule() {
                    @Override public String id() { return id; }

                    @Override public void apply() {
                        calls.add("apply:" + id);
                        visibleRuntime.clear();
                        visibleRuntime.add("partial-new");
                        throw new IllegalStateException(id + " non applicato");
                    }

                    @Override public void publish() {}

                    @Override public void compensate(RuntimeSnapshot previousSnapshot) {
                        calls.add("compensate:" + id + ":previous");
                        visibleRuntime.clear();
                        visibleRuntime.add("old");
                    }
                };
            }
        };
    }

    private static RuntimeActivationAdapter visibleAdapter(
        String id,
        List<String> calls,
        List<String> visibleRuntime
    ) {
        return new RuntimeActivationAdapter() {
            @Override public String id() { return id; }

            @Override public PreparedRuntimeModule prepare(RuntimeSnapshot snapshot) {
                calls.add("prepare:" + id);
                return new PreparedRuntimeModule() {
                    @Override public String id() { return id; }

                    @Override public void apply() {
                        calls.add("apply:" + id);
                    }

                    @Override public void publish() {
                        calls.add("publish:" + id);
                        visibleRuntime.clear();
                        visibleRuntime.add("candidate");
                    }

                    @Override public void compensate(RuntimeSnapshot previousSnapshot) {
                        calls.add("compensate:" + id + ":previous");
                        visibleRuntime.clear();
                        visibleRuntime.add("old");
                    }
                };
            }
        };
    }

    private static RuntimeActivationAdapter failingCompensation(String id, List<String> calls) {
        return adapter(id, calls, false, true);
    }

    private static RuntimeActivationAdapter failingApplyAndCompensation(String id, List<String> calls) {
        return adapter(id, calls, true, true);
    }

    private static RuntimeActivationAdapter adapter(
        String id,
        List<String> calls,
        boolean failApply,
        boolean failCompensation
    ) {
        return new RuntimeActivationAdapter() {
            @Override public String id() { return id; }

            @Override public PreparedRuntimeModule prepare(RuntimeSnapshot snapshot) {
                calls.add("prepare:" + id);
                return prepared(id, calls, failApply, failCompensation);
            }
        };
    }

    private static RuntimeMaterializer materializer(String id, String kind, int schemaVersion, List<String> calls) {
        return new RuntimeMaterializer() {
            @Override
            public RuntimeMaterializerDescriptor descriptor() {
                return new RuntimeMaterializerDescriptor(
                    id,
                    new RuntimeResourceKind(kind, schemaVersion),
                    List.of());
            }

            @Override
            public PreparedRuntimeMaterialization prepare(
                RuntimeMaterializationContext context,
                List<RuntimeResourceView> resources
            ) {
                calls.add("prepare:" + id + ":" + resources.size());
                return new PreparedRuntimeMaterialization() {
                    @Override public String id() { return id; }
                    @Override public void apply() { calls.add("apply:" + id); }
                    @Override public void publish() {}
                    @Override public void compensate(
                        RuntimeMaterializationContext previousContext,
                        List<RuntimeResourceView> previousResources
                    ) {
                        calls.add("compensate:" + id + ":" + previousResources.size());
                    }
                };
            }
        };
    }

    private static RuntimeMaterializer invalidMaterializer() {
        return new RuntimeMaterializer() {
            @Override
            public RuntimeMaterializerDescriptor descriptor() {
                return new RuntimeMaterializerDescriptor(
                    "server-settings",
                    new RuntimeResourceKind("server-settings", 1),
                    List.of());
            }

            @Override
            public PreparedRuntimeMaterialization prepare(
                RuntimeMaterializationContext context,
                List<RuntimeResourceView> resources
            )
                throws InvalidRuntimeResourceException {
                throw new InvalidRuntimeResourceException(
                    "La risorsa \"Impostazioni\" ha un valore non valido per difficulty.");
            }
        };
    }

    private static PreparedRuntimeModule prepared(String id, List<String> calls, boolean failApply) {
        return prepared(id, calls, failApply, false);
    }

    private static PreparedRuntimeModule prepared(
        String id,
        List<String> calls,
        boolean failApply,
        boolean failCompensation
    ) {
        return new PreparedRuntimeModule() {
            @Override public String id() { return id; }

            @Override public void apply() {
                calls.add("apply:" + id);
                if (failApply) throw new IllegalStateException(id + " non applicato");
            }

            @Override public void publish() {}

            @Override public void compensate(RuntimeSnapshot previousSnapshot) {
                calls.add("compensate:" + id + ":" + (previousSnapshot == null ? "none" : "previous"));
                if (failCompensation) throw new IllegalStateException(id + " non ripristinato");
            }
        };
    }

    private static RuntimeDeployment deployment(String acquiredId) {
        return deployment(acquiredId, EMPTY_HASH);
    }

    private static RuntimeDeployment deployment(String acquiredId, String hash) {
        return new RuntimeDeployment(
            acquiredId,
            "delivery-" + acquiredId,
            acquiredId,
            hash,
            RuntimeDeploymentStatus.STAGED,
            new byte[] {1});
    }

    private static OpenedDeploymentEnvelope opened() {
        return opened("acquired-new", EMPTY_CANONICAL);
    }

    private static OpenedDeploymentEnvelope opened(String acquiredDeploymentId, String canonical) {
        return new OpenedDeploymentEnvelope(
            new VerifiedDeploymentEnvelope(
                "runtime-snapshot",
                "tenant",
                "server",
                "installation",
                acquiredDeploymentId,
                sha256Hex(canonical),
                canonical.getBytes(StandardCharsets.UTF_8).length,
                new byte[] {1},
                List.of(),
                Optional.of(context(acquiredDeploymentId, sha256Hex(canonical)))),
            canonical.getBytes(StandardCharsets.UTF_8));
    }

    private static RuntimeSnapshot previousSnapshot() {
        return new RuntimeSnapshot(1, List.of(), List.of(), List.of(), EMPTY_HASH);
    }

    private static RuntimeMaterializationContext context(String deploymentId, String snapshotHash) {
        return new RuntimeMaterializationContext(
            deploymentId,
            snapshotHash,
            "local",
            "0".repeat(64),
            Optional.empty(), com.apeyron.theatron.api.runtime.RuntimeReferenceLookup.NONE, com.apeyron.theatron.api.runtime.RuntimeResourceLookup.NONE);
    }

    private static String sha256Hex(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
