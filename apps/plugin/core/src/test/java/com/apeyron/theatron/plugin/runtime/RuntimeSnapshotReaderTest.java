package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class RuntimeSnapshotReaderTest {

    private static final String CANONICAL = "{\"assets\":[{\"hash\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"mediaType\":\"image/png\",\"sizeBytes\":8},{\"hash\":\"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\",\"logicalPath\":\"textures/zeta.png\",\"mediaType\":\"image/png\",\"sizeBytes\":12}],\"formatVersion\":1,\"requiredCapabilities\":[\"flow\",\"world\"],\"resources\":[{\"body\":{\"nodes\":[{\"id\":\"b\"},{\"id\":\"a\"}]},\"key\":\"direct:flow/benvenuto\",\"kind\":\"example:opaque\",\"schemaVersion\":1},{\"assetHashes\":[\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\"],\"body\":{\"nested\":{\"a\":1,\"z\":true},\"orderedSteps\":[\"prima\",\"dopo\"],\"text\":\"Città\"},\"key\":\"direct:world/spawn\",\"kind\":\"theatron:world.point\",\"requiredCapabilities\":[\"world\"],\"schemaVersion\":1}]}";
    private static final String HASH = "c47ac0ba687adb36859468a7b2f671c67e9b2b1940ad4e995d6310d0c6e05f53";

    @Test
    void readsTheTypeScriptRuntimeSnapshotGoldenVector() throws Exception {
        RuntimeSnapshot snapshot = new RuntimeSnapshotReader().read(opened(CANONICAL, HASH));

        assertEquals(1, snapshot.formatVersion());
        assertEquals(HASH, snapshot.contentHash());
        assertEquals(java.util.List.of("flow", "world"), snapshot.requiredCapabilities());
        assertEquals("direct:flow/benvenuto", snapshot.resources().getFirst().key());
        assertEquals("example:opaque", snapshot.resources().getFirst().kind());
        assertEquals(2, snapshot.assets().size());
    }

    @Test
    void preservesSemanticLabelsFromTheSharedTypeScriptGoldenVector() throws Exception {
        JsonObject fixture = JsonParser.parseString(java.nio.file.Files.readString(
            java.nio.file.Path.of(System.getProperty("theatron.snapshotFixtures"), "semantic-labels-v1.json"))).getAsJsonObject();
        String canonical = fixture.get("canonical").getAsString();
        String hash = fixture.get("sha256").getAsString();
        RuntimeSnapshot snapshot = new RuntimeSnapshotReader().read(opened(canonical, hash));
        assertEquals("ready", snapshot.resources().getFirst().body().getAsJsonObject("nested")
            .getAsJsonObject("labels").get("primary").getAsString());
        assertThrows(DeploymentEnvelopeException.class,
            () -> new RuntimeSnapshotReader().read(opened(canonical.replace("ready", "changed"), hash)));
    }

    @Test
    void agreesWithTheIndependentOrdinalOrderingVectorAndSizeLimit() throws Exception {
        JsonObject fixture = JsonParser.parseString(java.nio.file.Files.readString(
            java.nio.file.Path.of(System.getProperty("theatron.snapshotFixtures"), "ordinal-order-v1.json"))).getAsJsonObject();
        String canonical = fixture.get("canonical").getAsString();
        RuntimeSnapshot snapshot = new RuntimeSnapshotReader().read(opened(canonical, fixture.get("sha256").getAsString()));
        assertEquals(java.util.List.of("story:a-b", "story:a.b", "story:a_b"), snapshot.resources().stream().map(RuntimeSnapshot.RuntimeResource::key).toList());
        assertEquals(fixture.get("maxSnapshotBytes").getAsInt(), RuntimeSnapshotReader.MAX_SNAPSHOT_BYTES);
        DeploymentEnvelopeException error = assertThrows(DeploymentEnvelopeException.class,
            () -> new RuntimeSnapshotReader().read(opened(" ".repeat(RuntimeSnapshotReader.MAX_SNAPSHOT_BYTES + 1), HASH)));
        assertEquals("runtime snapshot exceeds the supported size", error.getMessage());
    }

    @Test
    void preservesTheIndependentUnicodeStringVector() throws Exception {
        JsonObject fixture = JsonParser.parseString(java.nio.file.Files.readString(
            java.nio.file.Path.of(System.getProperty("theatron.snapshotFixtures"), "unicode-strings-v1.json"))).getAsJsonObject();
        RuntimeSnapshot snapshot = new RuntimeSnapshotReader().read(opened(fixture.get("canonical").getAsString(), fixture.get("sha256").getAsString()));
        assertEquals(fixture.getAsJsonObject("draft").getAsJsonArray("resources").get(0).getAsJsonObject().getAsJsonObject("body"),
            snapshot.resources().getFirst().body());
    }

    @Test
    void rejectsInvalidUtf8EvenIfReplacementCharactersMatchTheClaimedHash() throws Exception {
        String canonical = "{\"assets\":[],\"formatVersion\":1,\"requiredCapabilities\":[],\"resources\":[{\"body\":{\"text\":\"\ufffd\"},\"key\":\"fixture:utf8\",\"kind\":\"fixture:opaque\",\"schemaVersion\":1}]}";
        String hash = java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(canonical.getBytes(StandardCharsets.UTF_8)));
        String template = canonical.replace('\ufffd', 'x');
        byte[] invalid = template.getBytes(StandardCharsets.UTF_8);
        invalid[canonical.indexOf('\ufffd')] = (byte) 0x80;
        DeploymentEnvelopeException error = assertThrows(DeploymentEnvelopeException.class,
            () -> new RuntimeSnapshotReader().read(new OpenedDeploymentEnvelope(opened(template, hash).verified(), invalid)));
        assertEquals("runtime snapshot is not canonical", error.getMessage());
    }

    @Test
    void readsPlainDecimalNumbersIncludingExponentExtremes() throws Exception {
        JsonObject fixture = JsonParser.parseString(java.nio.file.Files.readString(
            java.nio.file.Path.of(System.getProperty("theatron.snapshotFixtures"), "plain-numbers-v1.json"))).getAsJsonObject();
        RuntimeSnapshot snapshot = new RuntimeSnapshotReader().read(opened(fixture.get("canonical").getAsString(), fixture.get("sha256").getAsString()));
        assertEquals(Double.MIN_VALUE, snapshot.resources().getFirst().body().get("tiny").getAsDouble());
        assertEquals(1e21, snapshot.resources().getFirst().body().get("large").getAsDouble());
    }

    @Test
    void rejectsNonCanonicalSnapshotBytes() {
        String notCanonical = "{\"formatVersion\":1,\"resources\":[],\"assets\":[],\"requiredCapabilities\":[]}";

        DeploymentEnvelopeException error = assertThrows(DeploymentEnvelopeException.class,
            () -> new RuntimeSnapshotReader().read(opened(notCanonical,
                "dacbc4076c6858204a4fa1eaf825f264c1935ffc41322a954f9c507eb86b95a5")));

        assertEquals("runtime snapshot is not canonical", error.getMessage());
    }

    @Test
    void rejectsUnsupportedFormatsAndWrongHashes() {
        JsonObject object = JsonParser.parseString(CANONICAL).getAsJsonObject();
        object.addProperty("formatVersion", 99);

        DeploymentEnvelopeException version = assertThrows(DeploymentEnvelopeException.class,
            () -> new RuntimeSnapshotReader().read(opened(object.toString(), HASH)));
        assertEquals("runtime snapshot format is not supported", version.getMessage());

        DeploymentEnvelopeException hash = assertThrows(DeploymentEnvelopeException.class,
            () -> new RuntimeSnapshotReader().read(opened(CANONICAL, "f".repeat(64))));
        assertEquals("runtime snapshot hash is not valid", hash.getMessage());
    }

    @Test
    void rejectsSnapshotsForAnotherExactTarget() {
        DeploymentEnvelopeException error = assertThrows(DeploymentEnvelopeException.class,
            () -> new RuntimeSnapshotReader("paper-26.2").read(opened(CANONICAL, HASH)));

        assertEquals("deployment targets another plugin build", error.getMessage());
    }

    @Test
    void rejectsRuntimeEnvelopesWithoutSignedMaterializationContext() {
        DeploymentEnvelopeException error = assertThrows(DeploymentEnvelopeException.class,
            () -> new RuntimeSnapshotReader("paper-1.21.4").read(openedWithoutContext(CANONICAL, HASH)));

        assertEquals("deployment materialization context is missing", error.getMessage());
    }

    private static OpenedDeploymentEnvelope opened(String json, String hash) {
        return new OpenedDeploymentEnvelope(
            new VerifiedDeploymentEnvelope(
                "runtime-snapshot",
                "tenant",
                "server",
                "installation",
                "acquired",
                hash,
                json.getBytes(StandardCharsets.UTF_8).length,
                new byte[] {1},
                java.util.List.of(),
                java.util.Optional.of(new RuntimeMaterializationContext(
                    "acquired", hash, "paper-1.21.4", "0".repeat(64), java.util.Optional.empty(), com.apeyron.theatron.api.runtime.RuntimeReferenceLookup.NONE, com.apeyron.theatron.api.runtime.RuntimeResourceLookup.NONE))),
            json.getBytes(StandardCharsets.UTF_8));
    }

    private static OpenedDeploymentEnvelope openedWithoutContext(String json, String hash) {
        return new OpenedDeploymentEnvelope(
            new VerifiedDeploymentEnvelope(
                "runtime-snapshot",
                "tenant",
                "server",
                "installation",
                "acquired",
                hash,
                json.getBytes(StandardCharsets.UTF_8).length,
                new byte[] {1},
                java.util.List.of(),
                java.util.Optional.empty()),
            json.getBytes(StandardCharsets.UTF_8));
    }
}
