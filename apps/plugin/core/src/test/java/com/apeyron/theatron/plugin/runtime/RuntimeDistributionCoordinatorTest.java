package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.plugin.link.Frames;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

import static com.apeyron.theatron.plugin.runtime.RuntimeDistributionCoordinator.Readiness.*;
import static org.junit.jupiter.api.Assertions.*;

final class RuntimeDistributionCoordinatorTest {
    @Test
    void retiredSocketCannotAdmitAPlanAfterTheNewIdentityResumes() {
        Harness h = new Harness();
        long oldLink = h.coordinator.resume();
        h.coordinator.suspend();
        long newLink = h.coordinator.resume();
        h.coordinator.fromLink(oldLink, () -> h.coordinator.accept(new JsonObject(), notice("old")));
        assertTrue(h.completions.isEmpty());
        h.coordinator.fromLink(newLink, () -> h.coordinator.accept(new JsonObject(), notice("new")));
        h.finish(READY);
        assertEquals("new", h.applied.getFirst().deliveryId());
    }

    @Test
    void readyPlanActivatesOnceEvenWhenCompletionIsDeliveredTwice() {
        Harness h = new Harness();
        var delivery = notice("ready");
        h.coordinator.accept(new JsonObject(), delivery);
        var callback = h.completions.removeFirst();
        callback.accept(READY);
        callback.accept(READY);
        assertEquals(List.of(delivery), h.applied);
        assertTrue(h.deferred.isEmpty());
    }

    @Test
    void olderRequestedDeliveryCannotReplaceTheLatestCandidate() {
        Harness h = new Harness();
        var latest = notice("latest");
        h.coordinator.accept(new JsonObject(), latest);
        var old = new Frames.DeploymentAvailable("old", "old", "b".repeat(64), 2,
            "/envelope", 100, List.of(), "2026-09-05T23:59:59Z");
        h.coordinator.accept(new JsonObject(), old);
        h.finish(READY);
        assertEquals(List.of(latest), h.applied);
        assertTrue(h.completions.isEmpty());
    }

    @Test
    void firstLinkDefersUntilRestartAndReplayedDeliveryActivatesWithoutRepublish() {
        Harness first = new Harness();
        var delivery = notice("first");
        first.coordinator.accept(new JsonObject(), delivery);
        assertTrue(first.applied.isEmpty());
        first.finish(RESTART_REQUIRED);
        assertEquals(List.of(delivery), first.deferred);
        assertTrue(first.applied.isEmpty());
        first.coordinator.close();
        Harness restarted = new Harness();
        restarted.coordinator.accept(new JsonObject(), delivery);
        restarted.finish(READY);
        assertEquals(List.of(delivery), restarted.applied);
    }

    @Test
    void readyServersActivateImmediatelyAndLaterReadinessDrainsRetainedDelivery() {
        Harness h = new Harness();
        var delivery = notice("a");
        h.coordinator.accept(new JsonObject(), delivery);
        h.finish(RESTART_REQUIRED);
        h.coordinator.accept(new JsonObject(), null);
        h.finish(READY);
        assertEquals(List.of(delivery), h.applied);
        assertEquals(List.of(delivery), h.deferred);
    }

    @Test
    void coalescesNoticesAndNeverActivatesBehindAnUnfinishedNewerPlan() {
        Harness h = new Harness();
        h.coordinator.accept(new JsonObject(), notice("old"));
        var latest = notice("latest");
        h.coordinator.accept(new JsonObject(), latest);
        h.coordinator.accept(new JsonObject(), latest);
        assertEquals(1, h.completions.size());
        h.finish(READY);
        assertTrue(h.applied.isEmpty());
        assertEquals(1, h.completions.size());
        h.finish(READY);
        assertEquals(List.of(latest), h.applied);
    }

    @Test
    void unlinkAndShutdownFenceLateProvisioningCallbacks() {
        Harness h = new Harness();
        h.coordinator.accept(new JsonObject(), notice("old-installation"));
        h.coordinator.clear();
        var next = notice("new-installation");
        h.coordinator.accept(new JsonObject(), next);
        h.finish(READY);
        assertTrue(h.applied.isEmpty());
        h.finish(READY);
        assertEquals(List.of(next), h.applied);
        h.coordinator.accept(new JsonObject(), notice("shutdown"));
        h.coordinator.close();
        h.finish(READY);
        assertEquals(List.of(next), h.applied);
    }

    @Test
    void suspensionWaitsForProvisioningSideEffectsBeforeIdentityCanChange() {
        Harness h = new Harness();
        h.coordinator.accept(new JsonObject(), notice("old"));
        var idle = h.coordinator.suspend();
        assertFalse(idle.isDone());
        h.coordinator.accept(new JsonObject(), notice("ignored-while-unlinking"));
        h.finish(READY);
        assertTrue(idle.isDone());
        assertTrue(h.applied.isEmpty());
        assertTrue(h.completions.isEmpty());
        h.coordinator.resume();
        h.coordinator.accept(new JsonObject(), notice("new"));
        h.finish(READY);
        assertEquals("new", h.applied.getFirst().deliveryId());
    }

    @Test
    void failedProvisioningReportsFailureAndCannotApplyOnAnUnrelatedLaterUpdate() {
        Harness h = new Harness();
        var delivery = notice("failed");
        h.coordinator.accept(new JsonObject(), delivery);
        h.finish(FAILED);
        assertEquals(List.of(delivery), h.failed);
        h.coordinator.accept(new JsonObject(), null);
        h.finish(READY);
        assertTrue(h.applied.isEmpty());
    }

    private static Frames.DeploymentAvailable notice(String id) {
        return new Frames.DeploymentAvailable(id, id, "a".repeat(64), 2, "/envelope", 100,
            List.of(), "2026-09-06T00:00:00Z");
    }

    private static final class Harness {
        final List<Consumer<RuntimeDistributionCoordinator.Readiness>> completions = new ArrayList<>();
        final List<Frames.DeploymentAvailable> applied = new ArrayList<>();
        final List<Frames.DeploymentAvailable> deferred = new ArrayList<>();
        final List<Frames.DeploymentAvailable> failed = new ArrayList<>();
        final RuntimeDistributionCoordinator coordinator = new RuntimeDistributionCoordinator(
            (update, completion) -> completions.add(completion), applied::add, deferred::add, failed::add);

        void finish(RuntimeDistributionCoordinator.Readiness readiness) { completions.removeFirst().accept(readiness); }
    }
}
