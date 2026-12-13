package com.apeyron.theatron.plugin.link;

import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;

import java.util.logging.Logger;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class LinkClientLifecycleTest {

    @Test
    void replacementHelloCarriesModuleHealthSuppliedAtConstruction() throws Exception {
        ServerCredential credential = new ServerCredential();
        Frames.ModuleHealth health = new Frames.ModuleHealth(
            null, 1, Set.of("presence"), Map.of(), Map.of());
        LinkClient replacement = new LinkClient(
            Logger.getLogger("test"),
            new LinkConfig("http://127.0.0.1:1"),
            emptyMetrics(),
            credential,
            () -> "0.2.5",
            () -> "1.21.4",
            () -> "Paper",
            () -> false,
            () -> health,
            Optional::empty,
            LinkClientLifecycleTest::ignoreFrame,
            (state, lastError, serverName) -> { }
        );

        try {
            Frames.Frame hello = Frames.parse(replacement.helloFrame());
            Frames.Frame heartbeat = Frames.parse(replacement.heartbeatFrame());

            assertEquals("presence", hello.payload().getAsJsonObject("moduleHealth")
                .getAsJsonArray("loaded").get(0).getAsString());
            assertEquals("presence", heartbeat.payload().getAsJsonObject("moduleHealth")
                .getAsJsonArray("loaded").get(0).getAsString());
        } finally {
            replacement.stop();
        }
    }

    @Test
    void stopDoesNotForgetCredentialSoRelinkCanReplaceClient() {
        ServerCredential credential = new ServerCredential();
        credential.set("fresh-server-token");

        LinkClient client = client(credential, Optional::empty);

        client.stop();

        assertEquals("fresh-server-token", credential.get().orElseThrow());
    }

    @Test
    void websocketUpgradeCarriesInstallationProofHeadersWhenIdentityIsAvailable() {
        ServerCredential credential = new ServerCredential();
        LinkClient client = client(credential, () -> Optional.of((method, path, body) -> Map.of(
            "x-theatron-proof-timestamp", "2026-08-20T12:00:00Z",
            "x-theatron-proof-nonce", "nonce-1",
            "x-theatron-proof-body-sha256", "empty-hash",
            "x-theatron-proof-signature", method + ":" + path + ":" + body.length
        )));

        Map<String, String> headers = client.websocketHeaders("server-token");

        assertEquals("Bearer server-token", headers.get("Authorization"));
        assertEquals(String.valueOf(GatewayContract.PROTOCOL_VERSION), headers.get(GatewayContract.PROTOCOL_HEADER));
        assertEquals("2026-08-20T12:00:00Z", headers.get("x-theatron-proof-timestamp"));
        assertEquals("nonce-1", headers.get("x-theatron-proof-nonce"));
        assertEquals("empty-hash", headers.get("x-theatron-proof-body-sha256"));
        assertEquals("GET:/gateway:0", headers.get("x-theatron-proof-signature"));

        client.stop();
    }

    @Test
    void onlyThisClientsDeactivationCloseRunsItsHookSoTheKernelCanTellItFromAnOutage() {
        ServerCredential credential = new ServerCredential();
        credential.set("server-token");
        LinkClient client = client(credential, Optional::empty);
        LinkClient other = client(credential, Optional::empty);
        java.util.concurrent.atomic.AtomicInteger deactivated = new java.util.concurrent.atomic.AtomicInteger();
        java.util.concurrent.atomic.AtomicInteger otherDeactivated = new java.util.concurrent.atomic.AtomicInteger();
        client.onServerDeactivated(deactivated::incrementAndGet);
        other.onServerDeactivated(otherDeactivated::incrementAndGet);
        client.start();
        other.start();
        try {
            client.onDisconnected(GatewayContract.CLOSE_GOING_AWAY, "engine restart");
            client.onDisconnected(GatewayContract.CLOSE_UNAUTHORIZED, "token expired");
            assertEquals(0, deactivated.get(), "An outage or an expired token is not the Engine's refusal");
            client.onDisconnected(GatewayContract.CLOSE_SERVER_INACTIVE, "server deactivated");
            client.onDisconnected(GatewayContract.CLOSE_SERVER_INACTIVE, "late duplicate");
            assertEquals(1, deactivated.get());
            assertEquals(LinkClient.State.STOPPED, client.state());
            assertEquals(0, otherDeactivated.get(), "Another client's close never reaches this client's hook");
            other.onDisconnected(GatewayContract.CLOSE_REQUIRED_UPDATE, "update the jar");
            assertEquals(0, otherDeactivated.get(), "Only close 4003 is a deactivation");
        } finally {
            client.stop();
            other.stop();
        }
    }

    private static LinkClient client(
        ServerCredential credential,
        java.util.function.Supplier<Optional<com.apeyron.theatron.plugin.runtime.InstallationProofSigner>> proofSigner
    ) {
        return new LinkClient(
            Logger.getLogger("test"),
            new LinkConfig("http://127.0.0.1:1"),
            emptyMetrics(),
            credential,
            () -> "0.2.0",
            () -> "1.21.8",
            () -> "Paper",
            proofSigner,
            LinkClientLifecycleTest::ignoreFrame,
            (state, lastError, serverName) -> { }
        );
    }

    private static void ignoreFrame(String type, JsonObject payload) {
    }

    private static ServerMetrics emptyMetrics() {
        return new ServerMetrics() {
            @Override public int onlinePlayers() { return 0; }
            @Override public double tps() { return 0; }
            @Override public long heapUsedMb() { return 0; }
            @Override public long heapMaxMb() { return 0; }
        };
    }
}
