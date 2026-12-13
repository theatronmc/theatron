package com.apeyron.theatron.packcompiler;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

final class ItemModelTest {
    @Test void consumesTheSameModelFixturesAsTypeScript() throws Exception {
        JsonArray cases = JsonParser.parseString(Files.readString(Path.of("../../packages/shared-types/fixtures/item-presentation/models.json"))).getAsJsonArray();
        for (var entry : cases) {
            JsonObject row = entry.getAsJsonObject();
            byte[] bytes = row.get("model").toString().getBytes(StandardCharsets.UTF_8);
            if (row.get("valid").getAsBoolean()) {
                JsonObject parsed = ItemModel.parse(bytes, "story:item/token");
                assertNotNull(parsed, row.get("name").getAsString());
                if (row.get("name").getAsString().equals("inverted-box")) {
                    JsonObject original = row.getAsJsonObject("model").getAsJsonArray("elements").get(0).getAsJsonObject();
                    JsonObject actual = parsed.getAsJsonArray("elements").get(0).getAsJsonObject();
                    assertEquals(original.get("from"), actual.get("from"));
                    assertEquals(original.get("to"), actual.get("to"));
                    assertEquals(original.getAsJsonObject("faces").getAsJsonObject("north").get("uv"),
                        actual.getAsJsonObject("faces").getAsJsonObject("north").get("uv"));
                }
            }
            else assertThrows(CompilationException.class, () -> ItemModel.parse(bytes, "story:item/token"), row.get("name").getAsString());
        }
    }
    @Test void normalizesBlockbenchGeometryToOwnedTextureLayers() throws Exception {
        byte[] bytes = Files.readAllBytes(Path.of("../../packages/shared-types/fixtures/item-presentation/altar2.json"));
        JsonObject source = JsonParser.parseString(new String(bytes, StandardCharsets.UTF_8)).getAsJsonObject();
        JsonObject model = ItemModel.parse(bytes, "story:item/altar", List.of("story:item/altar", "story:item/altar_layer1"));
        assertEquals(21, model.getAsJsonArray("elements").size());
        assertEquals(source.get("display"), model.get("display"));
        assertEquals(source.get("gui_light"), model.get("gui_light"));
        assertEquals("story:item/altar", model.getAsJsonObject("textures").get("layer0").getAsString());
        assertEquals("story:item/altar_layer1", model.getAsJsonObject("textures").get("layer1").getAsString());
        assertEquals("story:item/altar_layer1", model.getAsJsonObject("textures").get("particle").getAsString());
        for (int i = 0; i < 21; i++) {
            JsonObject element = model.getAsJsonArray("elements").get(i).getAsJsonObject();
            JsonObject original = source.getAsJsonArray("elements").get(i).getAsJsonObject();
            assertEquals(original.get("rotation"), element.get("rotation"));
            for (var face : element.getAsJsonObject("faces").entrySet()) {
                String expected = original.getAsJsonObject("faces").getAsJsonObject(face.getKey()).get("texture").getAsString().equals("#1") ? "#layer1" : "#layer0";
                assertEquals(expected, face.getValue().getAsJsonObject().get("texture").getAsString());
                assertEquals(original.getAsJsonObject("faces").getAsJsonObject(face.getKey()).get("uv"), face.getValue().getAsJsonObject().get("uv"));
            }
        }
        assertFalse(model.toString().contains("Downloads"));
        assertFalse(model.has("groups"));
    }
    @Test void acceptsLargerGeometryButRetainsElementAndByteLimits() throws Exception {
        JsonObject source = JsonParser.parseString(Files.readString(Path.of("../../packages/shared-types/fixtures/item-presentation/altar2.json"))).getAsJsonObject();
        JsonArray elements = source.getAsJsonArray("elements");
        JsonArray original = elements.deepCopy();
        elements.addAll(original);
        elements.addAll(original);
        byte[] bytes = source.toString().getBytes(StandardCharsets.UTF_8);
        assertTrue(bytes.length > 16 * 1024);
        assertEquals(512 * 1024, ItemModel.MAX_BYTES);
        assertEquals(63, ItemModel.parse(bytes, "story:item/altar").getAsJsonArray("elements").size());
        while (elements.size() < ItemModel.MAX_ELEMENTS + 1) elements.add(elements.get(0).deepCopy());
        byte[] tooManyElements = source.toString().getBytes(StandardCharsets.UTF_8);
        assertTrue(tooManyElements.length < ItemModel.MAX_BYTES);
        assertThrows(CompilationException.class, () -> ItemModel.parse(tooManyElements, "story:item/altar"));

        String valid = "{\"parent\":\"minecraft:item/generated\",\"textures\":{\"layer0\":\"story:item/token\"}}";
        String boundary = " ".repeat(ItemModel.MAX_BYTES - valid.length()) + valid;
        assertNotNull(ItemModel.parse(boundary.getBytes(StandardCharsets.UTF_8), "story:item/token"));
        assertThrows(CompilationException.class, () -> ItemModel.parse((" " + boundary).getBytes(StandardCharsets.UTF_8), "story:item/token"));
    }
    @Test void compilesMaximumGeometryAndTextureMappingWithinBudget() {
        JsonObject source = new JsonObject();
        JsonObject textures = new JsonObject();
        List<String> generated = new java.util.ArrayList<>();
        for (int index = 0; index < 32; index++) {
            textures.addProperty("texture_" + index, "pack:item/texture_" + index);
            generated.add("story:item/maximum_layer" + index);
        }
        source.add("textures", textures);
        JsonArray elements = new JsonArray();
        for (int index = 0; index < ItemModel.MAX_ELEMENTS; index++) {
            JsonObject element = new JsonObject();
            element.add("from", JsonParser.parseString("[0,0,0]"));
            element.add("to", JsonParser.parseString("[16,16,16]"));
            JsonObject face = new JsonObject();
            face.addProperty("texture", "#texture_" + (index % 32));
            JsonObject faces = new JsonObject();
            faces.add("north", face);
            element.add("faces", faces);
            elements.add(element);
        }
        source.add("elements", elements);
        byte[] bytes = source.toString().getBytes(StandardCharsets.UTF_8);
        assertTrue(bytes.length < ItemModel.MAX_BYTES);

        long started = System.nanoTime();
        JsonObject compiled = ItemModel.parse(bytes, "story:item/maximum", generated);
        long elapsedMillis = (System.nanoTime() - started) / 1_000_000;

        assertEquals(ItemModel.MAX_ELEMENTS, compiled.getAsJsonArray("elements").size());
        assertEquals(33, compiled.getAsJsonObject("textures").size());
        assertTrue(elapsedMillis < 5_000, "maximum model compilation took " + elapsedMillis + " ms");
    }
    @Test void ignoresDisplayContextsUnavailableOnTheTargetMinecraftVersion() {
        String source = """
            {
              "parent": "minecraft:item/handheld",
              "textures": {"layer0": "story:item/rifle"},
              "display": {
                "firstperson_righthand": {"rotation": [0, 90, 0]},
                "on_shelf": {"rotation": [0, 90, 0]}
              }
            }
            """;

        JsonObject display = ItemModel.parse(source.getBytes(StandardCharsets.UTF_8), "story:item/rifle")
            .getAsJsonObject("display");
        assertTrue(display.has("firstperson_righthand"));
        assertFalse(display.has("on_shelf"));
    }
    @Test void keepsMirroringNegativeDisplayScaleWithinVanillaBound() {
        String template = """
            {
              "parent": "minecraft:item/handheld",
              "textures": {"layer0": "story:item/pistol"},
              "display": {"firstperson_lefthand": {"rotation": [92, -90, 90], "scale": %s}}
            }
            """;

        JsonObject display = ItemModel.parse(template.formatted("[-0.6, 0.6, -0.6]").getBytes(StandardCharsets.UTF_8), "story:item/pistol")
            .getAsJsonObject("display");
        assertEquals(JsonParser.parseString("[-0.6, 0.6, -0.6]"), display.getAsJsonObject("firstperson_lefthand").get("scale"));
        assertDoesNotThrow(() -> ItemModel.parse(template.formatted("[-4, 4, -4]").getBytes(StandardCharsets.UTF_8), "story:item/pistol"));
        assertThrows(CompilationException.class, () -> ItemModel.parse(template.formatted("[-4.1, 1, 1]").getBytes(StandardCharsets.UTF_8), "story:item/pistol"));
        assertThrows(CompilationException.class, () -> ItemModel.parse(template.formatted("[1, 4.1, 1]").getBytes(StandardCharsets.UTF_8), "story:item/pistol"));
    }
    @Test void ordersGeneratedLayersAndDoesNotActivateHelpers() {
        String source = """
            {
              "parent": "minecraft:item/generated",
              "textures": {
                "helper": "story:item/unused",
                "layer1": "story:item/overlay",
                "layer0": "story:item/base",
                "particle": "story:item/particle"
              }
            }
            """;
        JsonObject model = ItemModel.parse(source.getBytes(StandardCharsets.UTF_8), "story:item/token",
            List.of("story:item/base", "story:item/overlay", "story:item/particle"));
        assertEquals("story:item/base", model.getAsJsonObject("textures").get("layer0").getAsString());
        assertEquals("story:item/overlay", model.getAsJsonObject("textures").get("layer1").getAsString());
        assertEquals("story:item/particle", model.getAsJsonObject("textures").get("particle").getAsString());
        assertFalse(model.getAsJsonObject("textures").has("layer2"));
        for (String invalid : new String[] {
            source.replace("\"layer0\": \"story:item/base\",", ""),
            "{\"parent\":\"minecraft:item/generated\",\"textures\":{" +
                "\"layer0\":\"story:item/0\",\"layer1\":\"story:item/1\",\"layer2\":\"story:item/2\"," +
                "\"layer3\":\"story:item/3\",\"layer4\":\"story:item/4\",\"layer5\":\"story:item/5\"}}"
        }) assertThrows(CompilationException.class, () -> ItemModel.parse(
            invalid.getBytes(StandardCharsets.UTF_8), "story:item/token"));
    }
    @Test void resolvesOnlyActiveGeometricAliasesAndParticleTextures() {
        String source = """
            {
              "textures": {
                "body": "story:item/body",
                "bodyAlias": "#body",
                "spark": "story:item/spark",
                "particle": "#spark",
                "future": "#missing_in_inactive_successor"
              },
              "elements": [{
                "from": [0, 0, 0], "to": [16, 16, 16],
                "faces": {"north": {"texture": "#bodyAlias"}}
              }],
              "overrides": [{"predicate": {"pulling": 1}, "model": "story:item/future"}]
            }
            """;
        JsonObject model = ItemModel.parse(source.getBytes(StandardCharsets.UTF_8), "story:item/weapon",
            List.of("story:item/body", "story:item/spark"));
        assertEquals("#layer0", model.getAsJsonArray("elements").get(0).getAsJsonObject()
            .getAsJsonObject("faces").getAsJsonObject("north").get("texture").getAsString());
        assertEquals("story:item/spark", model.getAsJsonObject("textures").get("particle").getAsString());

        for (String invalid : new String[] {
            source.replace("\"#bodyAlias\"", "\"#missing\""),
            source.replace("\"bodyAlias\": \"#body\"", "\"bodyAlias\": \"#cycle\", \"cycle\": \"#bodyAlias\"")
        }) assertThrows(CompilationException.class, () -> ItemModel.parse(
            invalid.getBytes(StandardCharsets.UTF_8), "story:item/weapon", List.of("story:item/body", "story:item/spark")));
    }
    @Test void refusesNonJsonAndOversizedBytes() {
        for (String invalid : new String[] { "{parent:'minecraft:item/generated',textures:{layer0:'story:item/token'}}", "{} {}", " ".repeat(ItemModel.MAX_BYTES + 1) }) {
            assertThrows(CompilationException.class, () -> ItemModel.parse(invalid.getBytes(StandardCharsets.UTF_8), "story:item/token"));
        }
        assertThrows(CompilationException.class, () -> ItemModel.parse(new byte[] {(byte) 0xc0}, "story:item/token"));
    }
}
