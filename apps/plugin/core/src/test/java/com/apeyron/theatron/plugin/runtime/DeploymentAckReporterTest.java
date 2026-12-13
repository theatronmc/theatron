package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.plugin.link.Frames;
import com.apeyron.theatron.plugin.link.GatewayContract;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class DeploymentAckReporterTest {

    @Test
    void sendsBoundedFailedAcksOnlyOncePerDeliveryAndHash() throws Exception {
        List<String> sent = new ArrayList<>();
        DeploymentAckReporter reporter = new DeploymentAckReporter(sent::add);
        RuntimeDeployment deployment = deployment();

        reporter.failed(deployment, "x".repeat(90), "Errore\n" + "m".repeat(600));
        reporter.failed(deployment, "other", "Altro errore");

        assertEquals(1, sent.size());
        Frames.Frame frame = Frames.parse(sent.get(0));
        assertEquals(GatewayContract.DEPLOYMENT_FAILED, frame.type());
        assertEquals(80, frame.payload().get("reasonCode").getAsString().length());
        assertEquals(500, frame.payload().get("message").getAsString().length());
        assertEquals(false, frame.payload().get("message").getAsString().contains("\n"));
    }

    private static RuntimeDeployment deployment() {
        return new RuntimeDeployment(
            "delivery-id",
            "delivery-id",
            "acquired-id",
            "a".repeat(64),
            RuntimeDeploymentStatus.FAILED,
            new byte[] {1});
    }
}
