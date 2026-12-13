package com.apeyron.theatron.plugin.link;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class FramesDeploymentAckTest {

    @Test
    void buildsDeploymentAckFramesThatMatchTheTypeScriptContract() throws Exception {
        Frames.Frame staged = Frames.parse(Frames.deploymentStaged("delivery-id", "a".repeat(64)));
        assertEquals(GatewayContract.DEPLOYMENT_STAGED, staged.type());
        assertEquals("delivery-id", staged.payload().get("deliveryId").getAsString());
        assertEquals("a".repeat(64), staged.payload().get("runtimeSnapshotContentHash").getAsString());
        assertEquals(false, staged.payload().has("reasonCode"));

        Frames.Frame applied = Frames.parse(Frames.deploymentApplied("delivery-id", "b".repeat(64)));
        assertEquals(GatewayContract.DEPLOYMENT_APPLIED, applied.type());
        assertEquals("delivery-id", applied.payload().get("deliveryId").getAsString());
        assertEquals("b".repeat(64), applied.payload().get("runtimeSnapshotContentHash").getAsString());

        Frames.Frame failed = Frames.parse(Frames.deploymentFailed(
            "delivery-id", "c".repeat(64), "download-failed", "Download non completato."));
        assertEquals(GatewayContract.DEPLOYMENT_FAILED, failed.type());
        assertEquals("download-failed", failed.payload().get("reasonCode").getAsString());
        assertEquals("Download non completato.", failed.payload().get("message").getAsString());
    }
}
