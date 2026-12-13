package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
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

final class HudDefinitionRuntimeContractTest {
    private static final String PRESENTATION_HASH = "a".repeat(64);

    @Test
    void parsesTheCanonicalHudContract() throws Exception {
        String raw = fixture();
        JsonObject fixture = JsonParser.parseString(raw).getAsJsonObject();

        List<NormalizedHudDefinition> definitions = HudDefinitionRuntimeContract.parseAll(
            context(PRESENTATION_HASH), List.of(resource(fixture)));

        assertEquals(raw, CanonicalJson.serialize(fixture));
        assertEquals("theatron:hud/default", definitions.getFirst().key());
        assertEquals("theatron:font/hud", definitions.getFirst().fontKey());
    }

    @Test
    void rejectsMissingGlyphReferencesAndPresentationMismatches() throws Exception {
        JsonObject fixture = JsonParser.parseString(fixture()).getAsJsonObject();
        fixture.getAsJsonObject("body").getAsJsonArray("layouts").get(0).getAsJsonObject()
            .getAsJsonArray("glyphKeys").set(0, JsonParser.parseString("\"theatron:glyph/missing\""));

        assertEquals(
            "theatron:hud/default body.layouts[0].glyphKeys[0]: glyph reference does not exist",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> HudDefinitionRuntimeContract.parseAll(context(PRESENTATION_HASH), List.of(resource(fixture))))
                .getMessage());

        JsonObject valid = JsonParser.parseString(fixture()).getAsJsonObject();
        assertEquals(
            "theatron:hud/default: presentation input hash does not match deployment",
            assertThrows(InvalidRuntimeResourceException.class,
                () -> HudDefinitionRuntimeContract.parseAll(context("b".repeat(64)), List.of(resource(valid))))
                .getMessage());
    }

    @Test
    void acceptsCompiledStoryTextSegmentsAndRejectsMalformedOnes() throws Exception {
        JsonObject fixture = JsonParser.parseString(fixture()).getAsJsonObject();
        JsonObject layout = fixture.getAsJsonObject("body").getAsJsonArray("layouts").get(0).getAsJsonObject();
        layout.add("segments", JsonParser.parseString(
            "[{\"kind\":\"literal\",\"text\":\"<gold>\"},{\"kind\":\"variable\",\"key\":\"story:coins\"},{\"kind\":\"context\",\"name\":\"health\"}]"));
        HudPlan plan = HudPlanParser.parse(context(PRESENTATION_HASH), List.of(resource(fixture)));
        assertEquals(List.of(new com.apeyron.theatron.api.story.StoryText.Literal("<gold>"),
                new com.apeyron.theatron.api.story.StoryText.VariableRef("story:coins"),
                new com.apeyron.theatron.api.story.StoryText.ContextRef("health")),
            HudRuntime.layout(plan, HudPlan.Display.ACTIONBAR).text().segments());

        for (String bad : List.of("[{\"kind\":\"context\",\"name\":\"npc\"}]", "[{\"kind\":\"variable\",\"key\":\"Coins\"}]", "\"{variable:story:coins}\"")) {
            layout.add("segments", JsonParser.parseString(bad));
            assertThrows(InvalidRuntimeResourceException.class,
                () -> HudDefinitionRuntimeContract.parseAll(context(PRESENTATION_HASH), List.of(resource(fixture))));
        }
    }

    private static RuntimeResourceView resource(JsonObject fixture) {
        return new RuntimeResourceView(
            fixture.get("key").getAsString(),
            fixture.get("kind").getAsString(),
            fixture.get("schemaVersion").getAsInt(),
            fixture.getAsJsonObject("body"),
            List.of("hud"),
            List.of("c".repeat(64)));
    }

    private static RuntimeMaterializationContext context(String presentationHash) {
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
            "acq_R7m2kP9", "f".repeat(64), "paper-1.21.4", presentationHash, pack);
    }

    private static String fixture() throws Exception {
        try (var input = HudDefinitionRuntimeContractTest.class.getResourceAsStream("/v1/hud-definition.valid.json")) {
            return new String(java.util.Objects.requireNonNull(input).readAllBytes(), StandardCharsets.UTF_8).stripTrailing();
        }
    }
}
