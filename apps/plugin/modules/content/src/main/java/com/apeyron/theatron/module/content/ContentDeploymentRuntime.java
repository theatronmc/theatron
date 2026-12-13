package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.RuntimePublicationGate;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.function.Consumer;

/** Owns the active Content registrations and publishes a plan only after their complete install. */
final class ContentDeploymentRuntime implements AutoCloseable {
    private final ContentDeploymentFactory factory;
    private final Consumer<ContentPlan> publisher;
    private final List<ContentDeployment> pendingCleanup = new ArrayList<>();
    private ContentDeployment active;

    ContentDeploymentRuntime(ContentDeploymentFactory factory, Consumer<ContentPlan> publisher) {
        this.factory = Objects.requireNonNull(factory, "content deployment factory");
        this.publisher = Objects.requireNonNull(publisher, "content plan publisher");
    }

    synchronized PreparedTransition prepare(ContentPlan next) throws Exception {
        ContentDeployment expected = active;
        ContentDeployment candidate = factory.prepare(next);
        try {
            ContentDeployment rollback = expected == null ? null : factory.prepare(expected.plan());
            return new PreparedTransition(expected, candidate, rollback);
        } catch (Exception failure) {
            try {
                candidate.discard();
            } catch (Exception cleanupFailure) {
                failure.addSuppressed(cleanupFailure);
            }
            throw failure;
        }
    }

    synchronized ContentPlan activePlan() {
        return active == null ? null : active.plan();
    }

    @Override
    public synchronized void close() throws Exception {
        Exception failure = null;
        if (active != null) {
            try {
                active.close();
                active = null;
            } catch (Exception cleanupFailure) {
                failure = aggregate(failure, cleanupFailure);
            }
        }
        try {
            drainPendingCleanup();
        } catch (Exception cleanupFailure) {
            failure = aggregate(failure, cleanupFailure);
        }
        if (failure != null) throw failure;
    }

    private void drainPendingCleanup() throws Exception {
        Exception failure = null;
        for (int index = pendingCleanup.size() - 1; index >= 0; index--) {
            try {
                pendingCleanup.get(index).close();
                pendingCleanup.remove(index);
            } catch (Exception cleanupFailure) {
                failure = aggregate(failure, cleanupFailure);
            }
        }
        if (failure != null) throw failure;
    }

    private void retainForCleanup(ContentDeployment deployment) {
        if (!pendingCleanup.contains(deployment)) pendingCleanup.add(deployment);
    }

    private static Exception aggregate(Exception failure, Exception next) {
        if (failure == null) failure = new Exception("content deployment cleanup failed");
        failure.addSuppressed(next);
        return failure;
    }

    final class PreparedTransition {
        private final ContentDeployment expected;
        private final ContentDeployment candidate;
        private ContentDeployment rollback;
        private boolean applied;
        private boolean discarded;

        private PreparedTransition(
            ContentDeployment expected,
            ContentDeployment candidate,
            ContentDeployment rollback
        ) {
            this.expected = expected;
            this.candidate = candidate;
            this.rollback = rollback;
        }

        ContentPlan plan() {
            return candidate.plan();
        }

        void apply() throws Exception {
            synchronized (ContentDeploymentRuntime.this) {
                if (discarded) throw new IllegalStateException("content transition was discarded");
                if (applied) throw new IllegalStateException("content transition is already applied");
                if (active != expected) throw new IllegalStateException("stale content transition");
                applied = true;
                replace();
            }
        }

        private void replace() throws Exception {
            ContentPlan previousPlan = expected == null ? null : expected.plan();
            try {
                drainPendingCleanup();
            } catch (Exception cleanupFailure) {
                discardSuppressing(candidate, cleanupFailure);
                discardRollbackSuppressing(cleanupFailure);
                throw cleanupFailure;
            }
            boolean candidateInvoked = false;
            try {
                if (expected != null) {
                    try {
                        expected.close();
                    } catch (Exception cleanupFailure) {
                        retainForCleanup(expected);
                        throw cleanupFailure;
                    }
                }
                candidateInvoked = true;
                candidate.apply();
                active = candidate;
            } catch (Exception failure) {
                restorePrevious(previousPlan, candidateInvoked, failure);
                throw failure;
            }
        }

        void publish() {
            synchronized (ContentDeploymentRuntime.this) {
                if (!applied || active != candidate) {
                    throw new IllegalStateException("content transition is not ready to publish");
                }
                discardRollbackInternal();
                publisher.accept(candidate.plan());
            }
        }

        void discardRollback() {
            synchronized (ContentDeploymentRuntime.this) {
                discardRollbackInternal();
            }
        }

        void discardPrepared() {
            synchronized (ContentDeploymentRuntime.this) {
                if (applied || discarded) return;
                discarded = true;
                RuntimeException failure = null;
                try {
                    candidate.discard();
                } catch (RuntimeException discardFailure) {
                    failure = discardFailure;
                }
                try {
                    discardRollbackInternal();
                } catch (RuntimeException discardFailure) {
                    if (failure == null) failure = discardFailure;
                    else failure.addSuppressed(discardFailure);
                }
                if (failure != null) throw failure;
            }
        }

        private void restorePrevious(ContentPlan previousPlan, boolean candidateInvoked, Exception failure) {
            if (candidateInvoked) closeSuppressing(candidate, failure);
            else discardSuppressing(candidate, failure);
            if (rollback == null) {
                active = null;
                publishEmpty(previousPlan, failure);
                return;
            }
            ContentDeployment restored = rollback;
            try {
                restored.apply();
                active = restored;
                rollback = null;
                RuntimePublicationGate.publish(() -> publisher.accept(previousPlan));
            } catch (Exception restoreFailure) {
                failure.addSuppressed(restoreFailure);
                closeSuppressing(restored, failure);
                active = null;
                publishEmpty(previousPlan, failure);
            }
        }

        private void discardRollbackInternal() {
            if (rollback == null) return;
            ContentDeployment unused = rollback;
            unused.discard();
            rollback = null;
        }

        private void discardRollbackSuppressing(Exception failure) {
            if (rollback == null) return;
            ContentDeployment unused = rollback;
            rollback = null;
            discardSuppressing(unused, failure);
        }

        private void closeSuppressing(ContentDeployment deployment, Exception failure) {
            try {
                deployment.close();
            } catch (Exception cleanupFailure) {
                failure.addSuppressed(cleanupFailure);
                retainForCleanup(deployment);
            }
        }

        private void publishEmpty(ContentPlan previousPlan, Exception failure) {
            if (previousPlan == null) return;
            try {
                RuntimePublicationGate.publish(
                    () -> publisher.accept(ContentPlan.empty(
                        previousPlan.acquiredDeploymentId(), previousPlan.presentationInputHash())));
            } catch (Exception publicationFailure) {
                failure.addSuppressed(publicationFailure);
            }
        }

        private static void discardSuppressing(ContentDeployment deployment, Exception failure) {
            try {
                deployment.discard();
            } catch (RuntimeException cleanupFailure) {
                failure.addSuppressed(cleanupFailure);
            }
        }
    }
}
