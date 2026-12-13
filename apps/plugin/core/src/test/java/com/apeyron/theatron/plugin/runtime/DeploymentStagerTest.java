package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.plugin.link.Frames;
import com.apeyron.theatron.plugin.link.TheatronHttp;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.PrivateKey;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class DeploymentStagerTest {

    @TempDir
    Path temp;

    @Test
    void interruptionLeavesTheEngineDeliveryReplayableInsteadOfSendingTerminalFailure() throws Exception {
        JsonObject fixture = fixture();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.start();
        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            List<String> acks = new ArrayList<>();
            DeploymentStager stager = stager(fixture, store, temp.resolve("staging"),
                "http://127.0.0.1:" + server.getAddress().getPort(), acks);
            Thread.currentThread().interrupt();
            try {
                assertTrue(!stager.stage(notice(fixture, 100)).ok());
                assertTrue(acks.isEmpty());
            } finally {
                Thread.interrupted();
            }
            assertTrue(store.activeDeploymentId().isEmpty());
        } finally {
            server.stop(0);
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void downloadsRuntimeAndAssetEnvelopesWithProofAndStagesThemWithoutActivating(boolean sharedAsset) throws Exception {
        JsonObject fixture = fixture();
        byte[] runtimeEnvelope = fixture.getAsJsonObject("envelope").toString().getBytes(StandardCharsets.UTF_8);
        byte[] assetEnvelope = fixture.getAsJsonObject("assetEnvelope").toString().getBytes(StandardCharsets.UTF_8);
        AtomicInteger runtimeRequests = new AtomicInteger();
        AtomicInteger assetRequests = new AtomicInteger();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.setExecutor(Executors.newCachedThreadPool());
        server.createContext("/runtime-envelope", exchange -> {
            runtimeRequests.incrementAndGet();
            assertProofHeaders(exchange);
            sendRange(exchange, runtimeEnvelope);
        });
        server.createContext("/asset-envelope", exchange -> {
            assetRequests.incrementAndGet();
            assertProofHeaders(exchange);
            sendRange(exchange, assetEnvelope);
        });
        server.start();

        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            List<String> acks = new ArrayList<>();
            Path staging = temp.resolve("staging");
            Files.createDirectories(staging);
            Files.write(staging.resolve("delivery-fixture.runtime.envelope.part"),
                java.util.Arrays.copyOf(runtimeEnvelope, 17));
            Path assetPart = staging.resolve("delivery-fixture." + fixture.get("assetHash").getAsString() + ".envelope.part");
            Files.write(assetPart, java.util.Arrays.copyOf(assetEnvelope, 17));

            DeploymentStager stager = stager(fixture, store, staging,
                "http://127.0.0.1:" + server.getAddress().getPort(), acks);

            Frames.DeploymentAvailable notice = notice(fixture, runtimeEnvelope.length);
            if (sharedAsset) notice = new Frames.DeploymentAvailable(notice.deliveryId(),
                notice.acquiredDeploymentId(), notice.runtimeSnapshotContentHash(), notice.protocolVersion(),
                notice.runtimeEnvelopePath(), notice.runtimeEnvelopeSizeBytes(),
                List.of(notice.assetEnvelopeRefs().getFirst(), notice.assetEnvelopeRefs().getFirst()), notice.requestedAt());
            DeploymentStagingResult result = stager.stage(notice);

            assertTrue(result.ok(), result.message());
            assertTrue(runtimeRequests.get() >= 1);
            assertTrue(assetRequests.get() >= 1);
            assertEquals(Optional.empty(), store.activeDeploymentId());
            RuntimeDeployment deployment = store.deployment("acquired-fixture").orElseThrow();
            assertEquals(RuntimeDeploymentStatus.STAGED, deployment.status());
            assertEquals("delivery-fixture", deployment.deliveryId());
            assertEquals(java.util.List.of(fixture.get("assetHash").getAsString()),
                store.deploymentAssets("acquired-fixture"));
            assertEquals(
                fixture.getAsJsonObject("envelope").getAsJsonObject("metadata")
                    .getAsJsonObject("resourcePack").get("uuid").getAsString(),
                store.presentation("acquired-fixture").orElseThrow()
                    .resourcePack().orElseThrow().uuid().toString());
            Frames.Frame ack = Frames.parse(acks.get(0));
            assertEquals("deployment.staged", ack.type());
            assertEquals("delivery-fixture", ack.payload().get("deliveryId").getAsString());
            assertEquals(deployment.runtimeSnapshotHash(),
                ack.payload().get("runtimeSnapshotContentHash").getAsString());
            assertTrue(stager.stage(notice).ok(), "A replay must reuse completed, verified asset bytes");
            Files.write(assetPart, new byte[assetEnvelope.length]);
            assertTrue(!stager.stage(notice).ok(), "An EOF response must not bypass envelope verification");
        } finally {
            server.stop(0);
        }
    }

    @Test
    void leavesTheActivePointerUnchangedWhenTheDownloadIsCorrupt() throws Exception {
        JsonObject fixture = fixture();
        byte[] brokenEnvelope = "{\"not\":\"an envelope\"}".getBytes(StandardCharsets.UTF_8);
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/runtime-envelope", exchange -> sendRange(exchange, brokenEnvelope));
        server.createContext("/asset-envelope", exchange -> sendRange(exchange, new byte[0]));
        server.start();

        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            store.upsertDeployment(new RuntimeDeployment(
                "old-logical", "old-delivery", "old-acquired", "old-hash",
                RuntimeDeploymentStatus.STAGED, new byte[] {1}));
            store.activate("old-acquired");
            DeploymentStager stager = stager(fixture, store, temp.resolve("staging"),
                "http://127.0.0.1:" + server.getAddress().getPort());

            DeploymentStagingResult result = stager.stage(notice(fixture, brokenEnvelope.length));

        assertTrue(!result.ok());
        assertEquals(Optional.of("old-acquired"), store.activeDeploymentId());
        assertEquals(Optional.empty(), store.deployment("acquired-fixture"));
        } finally {
            server.stop(0);
        }
    }

    @Test
    void doesNotStageAnythingWhenAnAssetEnvelopeDoesNotMatchTheNotice() throws Exception {
        JsonObject fixture = fixture();
        byte[] runtimeEnvelope = fixture.getAsJsonObject("envelope").toString().getBytes(StandardCharsets.UTF_8);
        byte[] assetEnvelope = fixture.getAsJsonObject("assetEnvelope").toString().getBytes(StandardCharsets.UTF_8);
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/runtime-envelope", exchange -> sendRange(exchange, runtimeEnvelope));
        server.createContext("/asset-envelope", exchange -> sendRange(exchange, assetEnvelope));
        server.start();

        try (RuntimeStore store = RuntimeStore.open(temp.resolve("runtime.db"))) {
            Frames.DeploymentAvailable notice = notice(fixture, runtimeEnvelope.length,
                "f".repeat(64), 7);
            DeploymentStager stager = stager(fixture, store, temp.resolve("staging"),
                "http://127.0.0.1:" + server.getAddress().getPort());

            DeploymentStagingResult result = stager.stage(notice);

            assertTrue(!result.ok());
            assertEquals("Asset deployment diverso dalla pubblicazione.", result.message());
            assertEquals(Optional.empty(), store.deployment("acquired-fixture"));
        } finally {
            server.stop(0);
        }
    }

    @Test
    void parsesDeploymentAvailableFailClosed() {
        JsonObject fixture = new JsonObject();
        fixture.addProperty("assetHash", "a".repeat(64));
        JsonObject payload = new JsonObject();
        payload.addProperty("available", true);
        payload.addProperty("deliveryId", "delivery-fixture");
        payload.addProperty("acquiredDeploymentId", "acquired-fixture");
        payload.addProperty("runtimeSnapshotContentHash", "b".repeat(64));
        payload.addProperty("protocolVersion", 1);
        payload.addProperty("runtimeEnvelopePath", "/runtime-envelope");
        payload.addProperty("runtimeEnvelopeSizeBytes", 100);
        payload.addProperty("assetEnvelopeCount", 1);
        payload.add("assetEnvelopeRefs", new JsonArray());

        assertEquals(null, Frames.deploymentAvailable(payload));
    }

    private DeploymentStager stager(JsonObject fixture, RuntimeStore store, Path staging, String engineUrl)
        throws Exception {
        return stager(fixture, store, staging, engineUrl, null);
    }

    private DeploymentStager stager(
        JsonObject fixture,
        RuntimeStore store,
        Path staging,
        String engineUrl,
        List<String> acks
    ) throws Exception {
        SealedDeploymentEnvelopeVerifier verifier = new SealedDeploymentEnvelopeVerifier(
            fixture.get("tenantId").getAsString(),
            fixture.get("serverId").getAsString(),
            fixture.get("installationId").getAsString(),
            fixture.get("wrappingKeyFingerprint").getAsString(),
            SealedDeploymentEnvelopeVerifier.importEcdsaPublicKeyPem(
                fixture.get("productRootPublicKeyPem").getAsString()));
        PrivateKey privateKey = SealedDeploymentEnvelopeVerifier.importRsaPrivateKeyPem(
            fixture.get("installationPrivateKeyPem").getAsString());
        return new DeploymentStager(
            () -> engineUrl,
            () -> Optional.of("server-token"),
            (method, path, body) -> Map.of(
                "X-Theatron-Proof-Timestamp", "2026-08-20T00:00:00Z",
                "X-Theatron-Proof-Nonce", "nonce-123456",
                "X-Theatron-Proof-Body-Sha256", "e3b0c44298fc1c149afbf4c8996fb924"
                    + "27ae41e4649b934ca495991b7852b855",
                "X-Theatron-Proof-Signature", "fixture-signature"),
            verifier,
            privateKey,
            store,
            staging,
            TheatronHttp.newClient(Runnable::run),
            acks == null ? null : acks::add);
    }

    private static Frames.DeploymentAvailable notice(JsonObject fixture, long runtimeSizeBytes) {
        return notice(fixture, runtimeSizeBytes, fixture.get("assetHash").getAsString(), 7);
    }

    private static Frames.DeploymentAvailable notice(
        JsonObject fixture,
        long runtimeSizeBytes,
        String assetHash,
        long assetSizeBytes
    ) {
        JsonObject payload = new JsonObject();
        payload.addProperty("available", true);
        payload.addProperty("deliveryId", "delivery-fixture");
        payload.addProperty("acquiredDeploymentId", "acquired-fixture");
        payload.addProperty("runtimeSnapshotContentHash",
            fixture.getAsJsonObject("envelope").getAsJsonObject("metadata")
                .get("runtimeSnapshotContentHash").getAsString());
        payload.addProperty("protocolVersion", 2);
        payload.addProperty("runtimeEnvelopePath", "/runtime-envelope");
        payload.addProperty("runtimeEnvelopeSizeBytes", runtimeSizeBytes);
        payload.addProperty("assetEnvelopeCount", 1);
        payload.addProperty("requestedAt", "2026-08-20T00:00:00Z");
        JsonObject asset = new JsonObject();
        asset.addProperty("hash", assetHash);
        asset.addProperty("mediaType", "image/png");
        asset.addProperty("sizeBytes", assetSizeBytes);
        asset.addProperty("logicalPath", "textures/fixture.png");
        asset.addProperty("envelopePath", "/asset-envelope");
        JsonArray assets = new JsonArray();
        assets.add(asset);
        payload.add("assetEnvelopeRefs", assets);
        return Frames.deploymentAvailable(payload);
    }

    private static JsonObject fixture() throws IOException {
        return JsonParser.parseString(new String(
            Objects.requireNonNull(DeploymentStagerTest.class.getResourceAsStream(
                "/sealed-runtime-envelope.fixture.json")).readAllBytes(),
            StandardCharsets.UTF_8)).getAsJsonObject();
    }

    private static void assertProofHeaders(HttpExchange exchange) {
        assertEquals("Bearer server-token", exchange.getRequestHeaders().getFirst("Authorization"));
        assertEquals("2026-08-20T00:00:00Z",
            exchange.getRequestHeaders().getFirst("X-Theatron-Proof-Timestamp"));
        assertEquals("nonce-123456", exchange.getRequestHeaders().getFirst("X-Theatron-Proof-Nonce"));
        assertTrue(exchange.getRequestHeaders().getFirst("Range").startsWith("bytes="));
    }

    private static void sendRange(HttpExchange exchange, byte[] bytes) throws IOException {
        String range = exchange.getRequestHeaders().getFirst("Range");
        if (range == null || !range.startsWith("bytes=")) {
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
            return;
        }
        String[] parts = range.substring("bytes=".length()).split("-", -1);
        int start = Integer.parseInt(parts[0]);
        if (start >= bytes.length) {
            exchange.getResponseHeaders().add("Content-Range", "bytes */" + bytes.length);
            exchange.sendResponseHeaders(416, -1);
            exchange.close();
            return;
        }
        int end = Math.min(Integer.parseInt(parts[1]), bytes.length - 1);
        byte[] chunk = java.util.Arrays.copyOfRange(bytes, start, end + 1);
        exchange.getResponseHeaders().add("Content-Range", "bytes " + start + "-" + end + "/" + bytes.length);
        exchange.sendResponseHeaders(206, chunk.length);
        exchange.getResponseBody().write(chunk);
        exchange.close();
    }
}
