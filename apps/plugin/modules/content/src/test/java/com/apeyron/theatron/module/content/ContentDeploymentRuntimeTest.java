package com.apeyron.theatron.module.content;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class ContentDeploymentRuntimeTest {
    @Test
    void failedReplacementRestoresRegistrationsBeforeReturning() throws Exception {
        ContentPlan populated = ContentRuntimeFixture.plan();
        ContentPlan empty = ContentPlan.empty(populated.presentationInputHash());
        List<String> calls = new ArrayList<>();
        AtomicReference<ContentPlan> published = new AtomicReference<>();
        AtomicBoolean failEmpty = new AtomicBoolean(true);
        ContentDeploymentRuntime runtime = new ContentDeploymentRuntime(
            plan -> deployment(plan, calls, plan.items().isEmpty() && failEmpty.getAndSet(false)),
            published::set);

        ContentDeploymentRuntime.PreparedTransition first = runtime.prepare(populated);
        first.apply();
        assertEquals(null, published.get());
        first.publish();

        assertThrows(IllegalStateException.class, () -> runtime.prepare(empty).apply());

        assertEquals(populated, runtime.activePlan());
        assertEquals(populated, published.get());
        assertEquals(List.of(
            "apply:1",
            "close:1",
            "apply:0",
            "close:0",
            "apply:1"), calls);

        ContentDeploymentRuntime.PreparedTransition successfulEmpty = runtime.prepare(empty);
        successfulEmpty.apply();
        assertEquals(populated, published.get());
        successfulEmpty.publish();
        assertEquals(empty, runtime.activePlan());
        assertEquals(empty, published.get());
        runtime.close();
        runtime.close();
    }

    @Test
    void preparationFailureDiscardsTheUnusedCandidate() throws Exception {
        ContentPlan populated = ContentRuntimeFixture.plan();
        List<String> calls = new ArrayList<>();
        AtomicBoolean failRollbackPreparation = new AtomicBoolean(false);
        ContentDeploymentRuntime runtime = new ContentDeploymentRuntime(plan -> {
            if (failRollbackPreparation.get() && !plan.items().isEmpty()) {
                throw new IllegalStateException("rollback prepare failed");
            }
            return deployment(plan, calls, false);
        }, ignored -> {});
        ContentDeploymentRuntime.PreparedTransition initial = runtime.prepare(populated);
        initial.apply();
        initial.publish();
        failRollbackPreparation.set(true);

        assertThrows(IllegalStateException.class,
            () -> runtime.prepare(ContentPlan.empty(populated.presentationInputHash())));

        assertEquals(List.of("apply:1", "discard:0"), calls);
        assertEquals(populated, runtime.activePlan());
    }

    @Test
    void failedInternalRestoreRetainsThePreviousPlanForCoordinatorCompensation() throws Exception {
        ContentPlan populated = ContentRuntimeFixture.plan();
        ContentPlan empty = ContentPlan.empty(populated.presentationInputHash());
        AtomicInteger populatedDeployments = new AtomicInteger();
        AtomicBoolean failEmpty = new AtomicBoolean(true);
        AtomicReference<ContentPlan> published = new AtomicReference<>();
        ContentDeploymentRuntime runtime = new ContentDeploymentRuntime(plan -> {
            boolean fail = plan.items().isEmpty()
                ? failEmpty.getAndSet(false)
                : populatedDeployments.incrementAndGet() == 2;
            return deployment(plan, new ArrayList<>(), fail);
        }, published::set);
        ContentDeploymentRuntime.PreparedTransition restored = runtime.prepare(populated);
        restored.apply();
        restored.publish();

        Exception failure = assertThrows(Exception.class, () -> runtime.prepare(empty).apply());

        assertEquals(1, failure.getSuppressed().length);
        assertEquals(null, runtime.activePlan());
        assertEquals(0, published.get().items().size());

        ContentDeploymentRuntime.PreparedTransition coordinatorRestore = runtime.prepare(populated);
        coordinatorRestore.apply();
        coordinatorRestore.publish();
        assertEquals(populated, runtime.activePlan());
        assertEquals(populated, published.get());
    }

    @Test
    void failedCleanupOwnershipIsRetainedAndRetriedBeforeTheNextMutation() throws Exception {
        ContentPlan populated = ContentRuntimeFixture.plan();
        ContentPlan empty = ContentPlan.empty(populated.presentationInputHash());
        AtomicInteger populatedDeployments = new AtomicInteger();
        AtomicInteger originalCloseAttempts = new AtomicInteger();
        List<String> calls = new ArrayList<>();
        ContentDeploymentRuntime runtime = new ContentDeploymentRuntime(plan -> {
            if (!plan.items().isEmpty() && populatedDeployments.incrementAndGet() == 1) {
                return new ContentDeployment() {
                    @Override public ContentPlan plan() { return plan; }
                    @Override public void apply() { calls.add("apply:original"); }
                    @Override public void close() {
                        calls.add("close:original");
                        if (originalCloseAttempts.getAndIncrement() == 0) {
                            throw new IllegalStateException("temporary close failure");
                        }
                    }
                };
            }
            return deployment(plan, calls, false);
        }, ignored -> {});
        runtime.prepare(populated).apply();

        assertThrows(IllegalStateException.class, () -> runtime.prepare(empty).apply());
        assertEquals(populated, runtime.activePlan());

        runtime.prepare(empty).apply();

        assertEquals(empty, runtime.activePlan());
        assertEquals(2, calls.stream().filter("close:original"::equals).count());
    }

    @Test
    void repeatedRetainedCleanupFailureLeavesTheActiveDeploymentUntouched() throws Exception {
        ContentPlan populated = ContentRuntimeFixture.plan();
        ContentPlan empty = ContentPlan.empty(populated.presentationInputHash());
        AtomicInteger populatedDeployments = new AtomicInteger();
        AtomicInteger activeApplies = new AtomicInteger();
        List<String> calls = new ArrayList<>();
        ContentDeploymentRuntime runtime = new ContentDeploymentRuntime(plan -> {
            if (!plan.items().isEmpty() && populatedDeployments.incrementAndGet() == 1) {
                return new ContentDeployment() {
                    @Override public ContentPlan plan() { return plan; }
                    @Override public void apply() { calls.add("apply:original"); }
                    @Override public void close() {
                        calls.add("close:original");
                        throw new IllegalStateException("persistent close failure");
                    }
                };
            }
            return new ContentDeployment() {
                @Override public ContentPlan plan() { return plan; }
                @Override public void apply() {
                    calls.add("apply:" + plan.items().size());
                    activeApplies.incrementAndGet();
                }
                @Override public void close() { calls.add("close:" + plan.items().size()); }
                @Override public void discard() { calls.add("discard:" + plan.items().size()); }
            };
        }, ignored -> {});
        runtime.prepare(populated).apply();

        assertThrows(IllegalStateException.class, () -> runtime.prepare(empty).apply());
        ContentPlan restoredPlan = runtime.activePlan();
        int appliesBeforeRetry = activeApplies.get();

        assertThrows(Exception.class, () -> runtime.prepare(empty).apply());

        assertEquals(restoredPlan, runtime.activePlan());
        assertEquals(appliesBeforeRetry, activeApplies.get());
        assertEquals(2, calls.stream().filter("close:original"::equals).count());
        assertEquals(2, calls.stream().filter("discard:0"::equals).count());
        assertEquals(1, calls.stream().filter("discard:1"::equals).count());
        assertEquals(1, calls.stream().filter("apply:1"::equals).count());
    }

    private static ContentDeployment deployment(ContentPlan plan, List<String> calls, boolean failApply) {
        return new ContentDeployment() {
            private boolean closed;

            @Override public ContentPlan plan() { return plan; }

            @Override
            public void apply() {
                calls.add("apply:" + plan.items().size());
                if (failApply) throw new IllegalStateException("candidate apply failed");
            }

            @Override
            public void close() {
                if (closed) return;
                closed = true;
                calls.add("close:" + plan.items().size());
            }

            @Override
            public void discard() {
                calls.add("discard:" + plan.items().size());
            }
        };
    }
}
