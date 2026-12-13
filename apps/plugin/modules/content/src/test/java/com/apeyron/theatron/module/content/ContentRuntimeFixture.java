package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.bukkit.Bukkit;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Optional;
import java.util.TreeSet;
import java.util.UUID;

final class ContentRuntimeFixture {
    static final String PRESENTATION_HASH = "a".repeat(64);

    private ContentRuntimeFixture() {}

    static ContentPlan plan() throws Exception {
        return parse(List.of(resource(json())));
    }

    static ContentPlan parse(JsonObject fixture) throws Exception {
        return parse(List.of(resource(fixture)));
    }

    static ContentPlan parse(List<RuntimeResourceView> resources) throws Exception {
        return parse(context(), resources);
    }

    static ContentPlan parse(RuntimeMaterializationContext context, List<RuntimeResourceView> resources) throws Exception {
        boolean startedServer = Bukkit.getServer() == null;
        if (startedServer) MockBukkit.mock();
        try {
            return ContentPlanParser.parse(context, resources, ContentRuntimeFixture::resolveTag);
        } finally {
            if (startedServer) MockBukkit.unmock();
        }
    }

    static JsonObject json() throws Exception {
        try (var input = ContentRuntimeFixture.class.getResourceAsStream("/v1/content-item.valid.json")) {
            return JsonParser.parseString(new String(
                java.util.Objects.requireNonNull(input).readAllBytes(), StandardCharsets.UTF_8)).getAsJsonObject();
        }
    }

    static RuntimeResourceView resource(JsonObject fixture) {
        return new RuntimeResourceView(
            fixture.get("key").getAsString(),
            fixture.get("kind").getAsString(),
            fixture.get("schemaVersion").getAsInt(),
            fixture.getAsJsonObject("body"),
            List.of("content"),
            List.of("b".repeat(64)));
    }

    static RuntimeMaterializationContext context() {
        RuntimeResourcePackManifest pack = new RuntimeResourcePackManifest(
            UUID.fromString("123e4567-e89b-12d3-a456-426614174001"),
            URI.create("https://theatron-assets.s3.de.io.cloud.ovh.net/resource-packs/fixture.zip"),
            "e".repeat(40),
            "d".repeat(64),
            4096,
            true,
            "Theatron story assets",
            46,
            new TreeSet<>(List.of("theatron:item/lightning_sword")),
            Optional.empty());
        return RuntimeMaterializationContext.verified(
            "acq_R7m2kP9", "f".repeat(64), "paper-1.21.4", PRESENTATION_HASH, pack);
    }

    static List<String> resolveTag(String tag) {
        return "minecraft:logs".equals(tag)
            ? List.of("minecraft:spruce_log", "minecraft:oak_log", "minecraft:birch_log")
            : List.of();
    }
}
