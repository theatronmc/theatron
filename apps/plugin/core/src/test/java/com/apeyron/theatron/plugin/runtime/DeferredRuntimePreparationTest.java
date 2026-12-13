package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimePreparationDeferredException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;
import static org.junit.jupiter.api.Assertions.*;

final class DeferredRuntimePreparationTest {
    private static final String JSON = "{\"assets\":[],\"formatVersion\":1,\"requiredCapabilities\":[],\"resources\":[]}";
    private static final String HASH = "dacbc4076c6858204a4fa1eaf825f264c1935ffc41322a954f9c507eb86b95a5";
    @TempDir Path temp;

    @Test void unavailablePreparationPreservesActiveAndStagedPointersUntilTheSameCandidateCanApply() throws Exception {
        for (boolean restore : List.of(false, true)) {
            try (var store = RuntimeStore.open(temp.resolve("runtime-" + restore + ".db"))) {
                store.upsertDeployment(deployment("old")); store.activate("old");
                store.upsertDeployment(deployment("next"));
                var ready = new AtomicBoolean(); var frames = new ArrayList<String>(); var calls = new ArrayList<String>();
                var coordinator = new RuntimeActivationCoordinator(store, new RuntimeSnapshotReader(),
                    List.of(adapter("first", calls, false, false), new RuntimeActivationAdapter() {
                        public String id() { return "waiting"; }
                        public PreparedRuntimeModule prepare(RuntimeSnapshot snapshot) throws Exception {
                            if (!ready.get()) throw new RuntimePreparationDeferredException("Code admission pending");
                            return adapter("ready", calls, false, false).prepare(snapshot);
                        }
                    }), frames::add);
                var deferred = restore ? coordinator.restoreActive(opened("old")) : coordinator.activate("next", opened("next"));
                assertEquals(ActivationStatus.DEFERRED, deferred.status()); assertFalse(deferred.ok());
                assertEquals(Optional.of("old"), store.activeDeploymentId());
                assertEquals(RuntimeDeploymentStatus.ACTIVE, store.deployment("old").orElseThrow().status());
                assertEquals(RuntimeDeploymentStatus.STAGED, store.deployment("next").orElseThrow().status());
                assertEquals(List.of("discard:first"), calls); assertTrue(frames.isEmpty());
                ready.set(true);
                var applied = restore ? coordinator.restoreActive(opened("old")) : coordinator.activate("next", opened("next"));
                assertTrue(applied.ok(), applied.message());
                assertEquals(Optional.of(restore ? "old" : "next"), store.activeDeploymentId());
                assertTrue(frames.stream().anyMatch(frame -> frame.contains("deployment.applied")));
            }
        }
    }

    @Test void temporaryExceptionAfterMutationIsCompensatedAndReportedAsFailure() throws Exception {
        try (var store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("old")); store.activate("old"); store.upsertDeployment(deployment("next"));
            var calls = new ArrayList<String>(); var frames = new ArrayList<String>();
            var coordinator = new RuntimeActivationCoordinator(store, new RuntimeSnapshotReader(),
                List.of(adapter("mutating", calls, true, false)), frames::add);
            var result = coordinator.activate("next", opened("next"));
            assertEquals(ActivationStatus.FAILED, result.status());
            assertEquals(List.of("apply:mutating", "compensate:mutating"), calls);
            assertEquals(Optional.of("old"), store.activeDeploymentId());
            assertTrue(frames.stream().anyMatch(frame -> frame.contains("deployment.failed")));
        }
    }

    @Test void retrySchedulerDrivesThePreservedSqliteCandidateAfterAdmissionBecomesReady() throws Exception {
        try (var store = RuntimeStore.open(temp.resolve("scheduled.db")); var io = new RuntimeIoExecutor("deferred-test", 2)) {
            store.upsertDeployment(deployment("old")); store.activate("old"); store.upsertDeployment(deployment("next"));
            var ready = new AtomicBoolean(); var frames = new java.util.concurrent.CopyOnWriteArrayList<String>();
            var errors = new java.util.concurrent.CopyOnWriteArrayList<Throwable>();
            var waiting = new RuntimeActivationAdapter() {
                public String id() { return "waiting"; }
                public PreparedRuntimeModule prepare(RuntimeSnapshot snapshot) throws Exception {
                    if (!ready.get()) throw new RuntimePreparationDeferredException("Admission pending");
                    return adapter("ready", new ArrayList<>(), false, false).prepare(snapshot);
                }
            };
            try (var queue = new RuntimeActivationRetryQueue(io, errors::add)) {
                queue.deploy(owner -> new RuntimeActivationCoordinator(store, new RuntimeSnapshotReader(), List.of(waiting),
                    RuntimeAtomicTransition.direct().owned(owner), frames::add).activate("next", opened("next")));
                assertTrue(io.submit(() -> true, () -> false).get(3, java.util.concurrent.TimeUnit.SECONDS));
                assertEquals(Optional.of("old"), store.activeDeploymentId()); assertTrue(frames.isEmpty());
                assertEquals(RuntimeDeploymentStatus.STAGED, store.deployment("next").orElseThrow().status());
                ready.set(true); queue.retry();
                assertTrue(io.submit(() -> true, () -> false).get(3, java.util.concurrent.TimeUnit.SECONDS));
                assertEquals(Optional.of("next"), store.activeDeploymentId());
                assertEquals(1, frames.stream().filter(frame -> frame.contains("deployment.applied")).count());
                assertTrue(errors.isEmpty(), errors.toString());
            }
        }
    }

    @Test void failedPreparationCleanupCannotBeSilentlyDeferred() throws Exception {
        try (var store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(deployment("next"));
            var calls = new ArrayList<String>(); var frames = new ArrayList<String>();
            var coordinator = new RuntimeActivationCoordinator(store, new RuntimeSnapshotReader(), List.of(
                adapter("first", calls, false, true), new RuntimeActivationAdapter() {
                    public String id() { return "waiting"; }
                    public PreparedRuntimeModule prepare(RuntimeSnapshot snapshot) throws Exception { throw new RuntimePreparationDeferredException("Pending"); }
                }), frames::add);
            assertEquals(ActivationStatus.FAILED, coordinator.activate("next", opened("next")).status());
            assertTrue(frames.stream().anyMatch(frame -> frame.contains("deployment.failed")));
        }
    }

    private static RuntimeActivationAdapter adapter(String id, List<String> calls, boolean failApply, boolean failDiscard) {
        return new RuntimeActivationAdapter() {
            public String id() { return id; }
            public PreparedRuntimeModule prepare(RuntimeSnapshot snapshot) {
                return new PreparedRuntimeModule() {
                    public String id() { return id; }
                    public void apply() throws Exception { calls.add("apply:" + id); if (failApply) throw new RuntimePreparationDeferredException("Too late to defer"); }
                    public void publish() {}
                    public void discard() { calls.add("discard:" + id); if (failDiscard) throw new IllegalStateException("Cleanup failed"); }
                    public void compensate(RuntimeSnapshot previous) { calls.add("compensate:" + id); }
                };
            }
        };
    }
    private static RuntimeDeployment deployment(String id) { return new RuntimeDeployment(id, "delivery-" + id, id, HASH, RuntimeDeploymentStatus.STAGED, new byte[] {1}); }
    private static OpenedDeploymentEnvelope opened(String id) {
        byte[] bytes = JSON.getBytes(StandardCharsets.UTF_8);
        return new OpenedDeploymentEnvelope(new VerifiedDeploymentEnvelope("runtime-snapshot", "tenant", "server", "installation", id, HASH,
            bytes.length, new byte[] {1}, List.of(), Optional.of(RuntimeMaterializationContext.verified(id, HASH, "local", "0".repeat(64), null))), bytes);
    }
}
