package com.apeyron.theatron.api.runtime;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.TreeSet;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class RuntimeMaterializationContextTest {

    @Test
    void canonicalEnvelopeMetadataFixtureIsByteStable() throws Exception {
        String raw;
        try (var input = getClass().getResourceAsStream("/v1/runtime-envelope-v2.metadata.json")) {
            raw = new String(Objects.requireNonNull(input).readAllBytes(), StandardCharsets.UTF_8).stripTrailing();
        }
        JsonObject metadata = JsonParser.parseString(raw).getAsJsonObject();

        assertEquals(raw, CanonicalJson.serialize(metadata));
        assertEquals(2, metadata.get("formatVersion").getAsInt());
        assertEquals("acq_R7m2kP9", metadata.get("acquiredDeploymentId").getAsString());
    }

    @Test
    void readsTheBedrockPackManifestOfTheCanonicalFixture() throws Exception {
        String raw;
        try (var input = getClass().getResourceAsStream("/v1/runtime-envelope-v2-bedrock.metadata.json")) {
            raw = new String(Objects.requireNonNull(input).readAllBytes(), StandardCharsets.UTF_8).stripTrailing();
        }
        JsonObject metadata = JsonParser.parseString(raw).getAsJsonObject();
        assertEquals(raw, CanonicalJson.serialize(metadata));
        JsonObject bedrock = metadata.getAsJsonObject("resourcePack").getAsJsonObject("bedrock");

        RuntimeBedrockPackManifest manifest = bedrock(bedrock, bedrock.get("mappingsUri").getAsString());

        assertEquals(List.of(1, 2, 3), manifest.version());
        assertEquals(2048, manifest.sizeBytes());
        assertEquals("2".repeat(64), manifest.mappingsSha256());
        assertEquals("Bedrock mappings URI is not on the approved HTTPS origin",
            assertThrows(IllegalArgumentException.class,
                () -> bedrock(bedrock, "https://storage.example.com/bedrock/mappings.json")).getMessage());
    }

    @Test
    void pinsTheOperatorOriginIncludingItsPort() {
        URI origin = URI.create("https://packs.example.test:8443");
        RuntimeResourcePackManifest.requireOrigin(origin, origin.resolve("/pack.zip"), "pack");
        for (String invalid : new String[] {
            "https://packs.example.test/file", "https://packs.example.test.evil:8443/file",
            "https://user@packs.example.test:8443/file", "https://packs.example.test:8443/file?secret",
            "http://packs.example.test:8443/file"
        }) {
            assertThrows(IllegalArgumentException.class,
                () -> RuntimeResourcePackManifest.requireOrigin(origin, URI.create(invalid), "pack"));
        }
    }

    @Test
    void acceptsOnlyTheApprovedHttpsPackOrigin() {
        IllegalArgumentException error = assertThrows(IllegalArgumentException.class, () -> manifest(
            "https://storage.example.com/resource-packs/fixture.zip"));

        assertEquals("resource pack URI is not on the approved HTTPS origin", error.getMessage());
    }

    @Test
    void enforcesPackPresentationPairing() throws Exception {
        RuntimeMaterializationContext context = new RuntimeMaterializationContext(
            "opaque-acquisition",
            "f".repeat(64),
            "paper-1.21.4",
            "a".repeat(64),
            Optional.of(manifest("https://theatron-assets.s3.de.io.cloud.ovh.net/resource-packs/fixture.zip")), com.apeyron.theatron.api.runtime.RuntimeReferenceLookup.NONE, com.apeyron.theatron.api.runtime.RuntimeResourceLookup.NONE);

        context.requirePresentation("theatron:item", "a".repeat(64), "theatron:item/lightning_sword");
        assertEquals(
            "theatron:item: presentation key is absent from resource pack: theatron:item/missing",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> context.requirePresentation("theatron:item", "a".repeat(64), "theatron:item/missing"))
                .getMessage());
    }

    private static RuntimeBedrockPackManifest bedrock(JsonObject json, String mappingsUri) {
        return new RuntimeBedrockPackManifest(
            URI.create(json.get("uri").getAsString()),
            json.get("sha256").getAsString(),
            json.get("sizeBytes").getAsLong(),
            UUID.fromString(json.get("uuid").getAsString()),
            json.getAsJsonArray("version").asList().stream().map(part -> part.getAsInt()).toList(),
            URI.create(mappingsUri),
            json.get("mappingsSha256").getAsString(),
            json.get("mappingsSizeBytes").getAsLong());
    }

    private static RuntimeResourcePackManifest manifest(String uri) {
        return new RuntimeResourcePackManifest(
            UUID.fromString("123e4567-e89b-12d3-a456-426614174001"),
            URI.create(uri),
            "e".repeat(40),
            "d".repeat(64),
            4096,
            true,
            "Theatron story assets",
            46,
            new TreeSet<>(List.of("theatron:item/lightning_sword")),
            Optional.empty());
    }
}
