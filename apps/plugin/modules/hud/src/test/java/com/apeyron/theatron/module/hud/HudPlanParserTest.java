package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Optional;
import java.util.TreeSet;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class HudPlanParserTest {
    @Test
    void convertsValidatedDefinitionsIntoAnImmutableTypedPlan() throws Exception {
        HudPlan plan = HudPlanParser.parse(context(), List.of(resource()));

        HudPlan.Definition definition = plan.definitions().get("theatron:hud/default");
        assertEquals("theatron:font/hud", definition.fontKey());
        assertEquals(57344, definition.glyphs().get("theatron:glyph/health"));
        assertEquals(HudPlan.Display.ACTIONBAR,
            definition.layouts().get("theatron:layout/default").display());
        assertEquals(1, plan.layoutCount());
        assertThrows(UnsupportedOperationException.class,
            () -> plan.definitions().clear());
    }

    static RuntimeResourceView resource() throws Exception {
        JsonObject fixture = fixture();
        return new RuntimeResourceView(
            fixture.get("key").getAsString(),
            fixture.get("kind").getAsString(),
            fixture.get("schemaVersion").getAsInt(),
            fixture.getAsJsonObject("body"),
            List.of("hud"),
            List.of("c".repeat(64)));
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
            new TreeSet<>(List.of("theatron:font/hud", "theatron:glyph/health", "theatron:hud/default")),
            Optional.empty());
        return RuntimeMaterializationContext.verified(
            "acq_R7m2kP9", "f".repeat(64), "paper-1.21.4", "a".repeat(64), pack);
    }

    private static JsonObject fixture() throws Exception {
        try (var input = HudPlanParserTest.class.getResourceAsStream("/v1/hud-definition.valid.json")) {
            return JsonParser.parseString(new String(
                java.util.Objects.requireNonNull(input).readAllBytes(), StandardCharsets.UTF_8)).getAsJsonObject();
        }
    }
}
