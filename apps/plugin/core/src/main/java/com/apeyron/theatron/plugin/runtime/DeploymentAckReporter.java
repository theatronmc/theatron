package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.plugin.link.Frames;

import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;

public final class DeploymentAckReporter {

    private static final int MAX_REASON_CODE_LENGTH = 80;
    private static final int MAX_MESSAGE_LENGTH = 500;

    private final Consumer<String> outbound;
    private final Set<String> sent = ConcurrentHashMap.newKeySet();

    public DeploymentAckReporter(Consumer<String> outbound) {
        this.outbound = outbound;
    }

    public void staged(RuntimeDeployment deployment) {
        sendOnce("staged", deployment, Frames.deploymentStaged(
            deployment.deliveryId(), deployment.runtimeSnapshotHash()));
    }

    public void applied(RuntimeDeployment deployment) {
        sendOnce("applied", deployment, Frames.deploymentApplied(
            deployment.deliveryId(), deployment.runtimeSnapshotHash()));
    }

    public void failed(RuntimeDeployment deployment, String reasonCode, String message) {
        sendOnce("failed", deployment, Frames.deploymentFailed(
            deployment.deliveryId(),
            deployment.runtimeSnapshotHash(),
            bounded(reasonCode, MAX_REASON_CODE_LENGTH, "deployment-failed"),
            bounded(message, MAX_MESSAGE_LENGTH, "Deployment non applicato.")));
    }

    public void failed(String deliveryId, String runtimeSnapshotContentHash, String reasonCode, String message) {
        String key = "failed:" + deliveryId + ":" + runtimeSnapshotContentHash;
        if (sent.add(key)) {
            outbound.accept(Frames.deploymentFailed(
                deliveryId,
                runtimeSnapshotContentHash,
                bounded(reasonCode, MAX_REASON_CODE_LENGTH, "deployment-failed"),
                bounded(message, MAX_MESSAGE_LENGTH, "Deployment non applicato.")));
        }
    }

    private void sendOnce(String status, RuntimeDeployment deployment, String frame) {
        String key = status + ":" + deployment.deliveryId() + ":" + deployment.runtimeSnapshotHash();
        if (sent.add(key)) outbound.accept(frame);
    }

    private static String bounded(String value, int maxLength, String fallback) {
        if (value == null || value.isBlank()) return fallback;
        String cleaned = value.replace('\n', ' ').replace('\r', ' ').trim();
        if (cleaned.length() <= maxLength) return cleaned;
        return cleaned.substring(0, maxLength);
    }
}
