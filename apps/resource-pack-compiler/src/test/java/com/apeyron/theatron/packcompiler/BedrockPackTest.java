package com.apeyron.theatron.packcompiler;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.Collectors;
import java.util.stream.StreamSupport;
import java.util.zip.ZipFile;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** The Bedrock Pack (ADR-0152, Sprint 199.2): the compiler's second output, driven through the compile seam. */
final class BedrockPackTest {
    private static final String PRESENTATION_HASH = "a".repeat(64);
    private static final String MODULE_PLAN_HASH = "b".repeat(64);
    private static final Path GOLDENS = Path.of("src/test/resources/bedrock");
    private static final int RED = 0xffff0000, BLUE = 0xff0000ff, GREEN = 0xff00ff00;

    @TempDir Path temporary;

    /** The one pin both languages read: shared-types' Bedrock Coverage contract (`bedrock-coverage.test.ts` is its twin). */
    @Test
    void ruleConstantsMatchTheSharedCoverageFixture() throws Exception {
        JsonObject contract = contract();
        assertEquals(strings(contract.getAsJsonArray("mappedVariants")).stream().collect(Collectors.toSet()), BedrockCoverage.MAPPED_VARIANTS);
        assertEquals(strings(contract.getAsJsonArray("translatedComponents")), BedrockCoverage.TRANSLATED_COMPONENTS);
        assertEquals(Set.copyOf(strings(contract.getAsJsonArray("damageableCarriers"))), BedrockCoverage.DAMAGEABLE_CARRIERS);
        assertEquals(Set.copyOf(strings(contract.getAsJsonArray("wornSlots"))), BedrockCoverage.WORN_SLOTS);
        Map<String, String> reasons = new TreeMap<>();
        contract.getAsJsonObject("reasons").entrySet().forEach(entry -> reasons.put(entry.getKey(), entry.getValue().getAsString()));
        assertEquals(reasons, new TreeMap<>(BedrockCoverage.REASONS));
    }

    /** The conversion report's reasons and list limit, as the card reads them (`resource-pack-contract.test.ts` is its twin). */
    @Test
    void conversionReportConstantsMatchTheSharedCoverageFixture() throws Exception {
        JsonObject conversion = contract().getAsJsonObject("conversion");
        assertEquals(strings(conversion.getAsJsonArray("skipReasons")), Arrays.stream(BedrockOutput.SkipReason.values())
            .map(reason -> JsonParser.parseString(Json.write(reason)).getAsString()).toList());
        assertEquals(conversion.get("skippedListLimit").getAsInt(), BedrockOutput.SKIPPED_LIST_LIMIT);
    }

    /** Behaviour, not only constants: the same cases `bedrock-coverage.test.ts` runs. */
    @Test
    void wearableAndWornFollowTheSharedCases() throws Exception {
        JsonObject cases = contract().getAsJsonObject("cases");
        for (JsonElement element : cases.getAsJsonArray("wearable")) {
            JsonObject row = element.getAsJsonObject();
            assertEquals(row.get("wearable").getAsBoolean(),
                BedrockCoverage.wearable(row.get("carrier").getAsString(), row.getAsJsonObject("dataComponents")), row.get("name").getAsString());
        }
        for (JsonElement element : cases.getAsJsonArray("worn")) {
            JsonObject row = element.getAsJsonObject();
            assertEquals(row.get("worn").getAsBoolean(),
                BedrockCoverage.worn(row.get("carrier").getAsString(), row.getAsJsonObject("dataComponents")), row.get("name").getAsString());
        }
    }

    @Test
    void javaPackAndResultAreUnchangedAndBedrockFilesAppearOnlyWhenAsked() throws Exception {
        Fixture f = new Fixture(temporary);
        List<CompilerInput.SourceAsset> assets = List.of(
            f.texture("theatron:wand", "texture", "layer0", null, png(16, 16, RED)),
            f.model("theatron:wand", "model", cube(new double[] {4, 0, 6}, new double[] {12, 8, 10})));
        List<CompilerInput.RuntimeResource> resources = List.of(resource("theatron:wand", "theatron:item/wand", "minecraft:paper", null, null));
        Path java = f.cli("java", assets, resources, false);
        Path bedrock = f.cli("bedrock", assets, resources, true);
        assertArrayEquals(Files.readAllBytes(java.resolve("pack.zip")), Files.readAllBytes(bedrock.resolve("pack.zip")));
        assertFalse(Files.exists(java.resolve(BedrockPack.PACK_FILE)));
        assertFalse(Files.exists(java.resolve(BedrockPack.MAPPINGS_FILE)));
        JsonObject javaResult = JsonParser.parseString(Files.readString(java.resolve("result.json"))).getAsJsonObject();
        JsonObject bedrockResult = JsonParser.parseString(Files.readString(bedrock.resolve("result.json"))).getAsJsonObject();
        assertFalse(javaResult.has("bedrock"));
        JsonObject output = bedrockResult.remove("bedrock").getAsJsonObject();
        assertEquals(javaResult, bedrockResult);
        JsonObject pack = output.getAsJsonObject("pack");
        assertEquals(Set.of("sha256", "sizeBytes", "uuid", "version", "mappingsSha256", "mappingsSizeBytes"), pack.keySet());
        assertEquals(hash(Files.readAllBytes(bedrock.resolve(BedrockPack.PACK_FILE))), pack.get("sha256").getAsString());
        assertEquals(Files.size(bedrock.resolve(BedrockPack.PACK_FILE)), pack.get("sizeBytes").getAsLong());
        assertEquals(hash(Files.readAllBytes(bedrock.resolve(BedrockPack.MAPPINGS_FILE))), pack.get("mappingsSha256").getAsString());
        assertEquals(Files.size(bedrock.resolve(BedrockPack.MAPPINGS_FILE)), pack.get("mappingsSizeBytes").getAsLong());
        assertTrue(output.get("failure").isJsonNull());
        assertEquals(JsonParser.parseString("[{\"key\":\"theatron:wand\",\"outcome\":\"mapped\",\"reasons\":[]}]"), output.get("items"));
        JsonObject manifest = f.bedrockJson("bedrock", "manifest.json");
        JsonObject header = manifest.getAsJsonObject("header");
        assertEquals(pack.get("uuid"), header.get("uuid"));
        assertEquals(pack.get("version"), header.get("version"));
        assertEquals(3, header.getAsJsonArray("version").size());
        header.getAsJsonArray("version").forEach(part -> assertTrue(part.getAsInt() >= 0));
        JsonObject module = manifest.getAsJsonArray("modules").get(0).getAsJsonObject();
        assertEquals("resources", module.get("type").getAsString());
        assertNotEquals(header.get("uuid"), module.get("uuid"));
    }

    /** Each carrier family as its Geyser v2 definitions: mapped variants win over the base, the rest name what Bedrock lacks. */
    @ParameterizedTest
    @ValueSource(strings = {"bow", "crossbow", "crossbow-charged-only", "shield", "fishing_rod", "damaged", "furniture-storage-open"})
    void eachVariantFamilyMapsWhatGeyserCanSelect(String family) throws Exception {
        Fixture f = new Fixture(temporary);
        Family spec = Family.of(family);
        List<CompilerInput.SourceAsset> assets = new ArrayList<>();
        assets.add(f.texture(spec.key, "texture", "layer0", null, png(16, 16, RED)));
        assets.add(f.model(spec.key, "model", cube(new double[] {6, 0, 6}, new double[] {10, 16, 10})));
        JsonArray variants = new JsonArray();
        for (String[] variant : spec.variants) {
            String modelId = variant[1] == null ? variant[0] : variant[0] + "_" + variant[1];
            JsonObject entry = new JsonObject();
            entry.addProperty("state", variant[0]);
            if (variant[1] != null) entry.addProperty("index", Integer.parseInt(variant[1]));
            entry.addProperty("model", modelId);
            variants.add(entry);
            assets.add(f.model(spec.key, modelId, cube(new double[] {6, 0, 6}, new double[] {10, 12, 10})));
            assets.add(f.texture(spec.key, modelId + "_texture", "layer0", modelId, png(16, 16, BLUE)));
        }
        CompilationResult result = f.compile(family, assets, List.of(resource(spec.key, spec.presentation, spec.material, variants, null)), true);
        assertGolden(family + "-mappings.json", new String(Files.readAllBytes(temporary.resolve(family).resolve(BedrockPack.MAPPINGS_FILE)), StandardCharsets.UTF_8));
        BedrockOutput.Item item = result.bedrock().items().get(0);
        assertEquals(spec.reasons, item.reasons(), family);
        assertEquals(spec.reasons.isEmpty() ? BedrockOutput.MAPPED : BedrockOutput.MAPPED_WITH_DIFFERENCES, item.outcome(), family);
        Map<String, byte[]> entries = f.bedrockEntries(family);
        for (JsonElement definition : f.mappings(family).getAsJsonObject("items").getAsJsonArray(spec.material)) {
            String name = definition.getAsJsonObject().get("bedrock_identifier").getAsString().substring("theatron:".length());
            assertNotNull(entries.get("textures/theatron/" + name + ".png"), name);
            JsonObject attachable = f.bedrockJson(family, "attachables/theatron/" + name + ".json");
            assertEquals("theatron:" + name, attachable.getAsJsonObject("minecraft:attachable").getAsJsonObject("description").get("identifier").getAsString());
        }
        assertPathsAndIdentifiers(f, family);
    }

    @Test
    void flatItemsComposeTheirLayersIntoOneIconAndHandheldParentsAreHeldLikeTools() throws Exception {
        Fixture f = new Fixture(temporary);
        byte[] base = png(16, 16, RED);
        int[] half = new int[16 * 16];
        for (int index = 0; index < 8 * 16; index++) half[index] = BLUE;
        byte[] overlay = Png.encode(16, 16, half);
        byte[] blade = png(16, 16, GREEN);
        List<CompilerInput.SourceAsset> assets = List.of(
            f.texture("theatron:badge", "base", "layer0", null, base),
            f.texture("theatron:badge", "overlay", "layer1", null, overlay),
            f.texture("theatron:knife", "texture", "layer0", null, blade),
            f.model("theatron:knife", "model", "{\"parent\":\"minecraft:item/handheld\",\"textures\":{\"layer0\":\"vendor:item/knife\"}}"
                .getBytes(StandardCharsets.UTF_8)));
        CompilationResult result = f.compile("flat", assets, List.of(
            resource("theatron:badge", "theatron:item/badge", "minecraft:paper", null, null),
            resource("theatron:knife", "theatron:item/knife", "minecraft:paper", null, null)), true);
        assertEquals(List.of(BedrockOutput.MAPPED, BedrockOutput.MAPPED), result.bedrock().items().stream().map(BedrockOutput.Item::outcome).toList());
        Map<String, byte[]> entries = f.bedrockEntries("flat");
        String badge = BedrockItem.name("theatron:item/badge"), knife = BedrockItem.name("theatron:item/knife");
        BufferedImage icon = ImageIO.read(new ByteArrayInputStream(entries.get("textures/theatron/" + badge + ".png")));
        assertEquals(16, icon.getWidth());
        assertEquals(BLUE, icon.getRGB(3, 2));
        assertEquals(RED, icon.getRGB(3, 12));
        assertArrayEquals(blade, entries.get("textures/theatron/" + knife + ".png"));
        assertTrue(entries.keySet().stream().noneMatch(path -> path.startsWith("attachables/")));
        JsonArray definitions = f.mappings("flat").getAsJsonObject("items").getAsJsonArray("minecraft:paper");
        assertFalse(options(definitions, "theatron:" + badge).get("display_handheld").getAsBoolean());
        assertTrue(options(definitions, "theatron:" + knife).get("display_handheld").getAsBoolean());
        assertTrue(options(definitions, "theatron:" + knife).get("allow_offhand").getAsBoolean());
        JsonObject atlas = f.bedrockJson("flat", "textures/item_texture.json");
        assertEquals("atlas.items", atlas.get("texture_name").getAsString());
        assertEquals("textures/theatron/" + badge, atlas.getAsJsonObject("texture_data").getAsJsonObject("theatron." + badge).get("textures").getAsString());
    }

    @Test
    void cuboidItemsGetGeometryHoldAnimationsAnAttachableAndARenderedIcon() throws Exception {
        Fixture f = new Fixture(temporary);
        JsonObject model = JsonParser.parseString("""
            {"textures":{"body":"vendor:item/body"},
             "elements":[{"from":[4,0,6],"to":[12,8,10],
               "rotation":{"angle":22.5,"axis":"y","origin":[8,4,8]},
               "faces":{"north":{"texture":"#body","uv":[0,0,8,8]},"up":{"texture":"#body"},"south":{"texture":"#body","rotation":90},
                        "east":{"texture":"#body"},"west":{"texture":"#body"},"down":{"texture":"#body"}}}],
             "display":{"gui":{"rotation":[30,225,0],"scale":[0.625,0.625,0.625]},
                        "firstperson_righthand":{"rotation":[0,90,0],"translation":[1,2,3],"scale":[0.5,0.5,0.5]}}}
            """).getAsJsonObject();
        List<CompilerInput.SourceAsset> assets = List.of(
            f.texture("theatron:lantern", "texture", "layer0", null, png(16, 16, RED)),
            f.model("theatron:lantern", "model", model.toString().getBytes(StandardCharsets.UTF_8)));
        f.compile("cuboid", assets, List.of(resource("theatron:lantern", "theatron:item/lantern", "minecraft:paper", null, null)), true);
        String name = BedrockItem.name("theatron:item/lantern");
        JsonObject geometry = f.bedrockJson("cuboid", "models/entity/theatron/" + name + ".geo.json")
            .getAsJsonArray("minecraft:geometry").get(0).getAsJsonObject();
        assertEquals("geometry.theatron." + name, geometry.getAsJsonObject("description").get("identifier").getAsString());
        assertEquals(16, geometry.getAsJsonObject("description").get("texture_width").getAsInt());
        JsonArray bones = geometry.getAsJsonArray("bones");
        assertEquals(List.of("theatron_item", "theatron_item_x", "theatron_item_y", "theatron_item_z"),
            StreamSupport.stream(bones.spliterator(), false).map(bone -> bone.getAsJsonObject().get("name").getAsString()).toList());
        JsonObject root = bones.get(0).getAsJsonObject();
        assertEquals("context.item_slot == 'head' ? 'head' : q.item_slot_to_bone_name(context.item_slot)", root.get("binding").getAsString());
        for (int index = 0; index < 4; index++) {
            JsonObject bone = bones.get(index).getAsJsonObject();
            assertEquals(JsonParser.parseString("[0,8,0]"), bone.get("pivot"), "every bone turns about Java's model centre, not the cubes' bounds");
            if (index > 0) assertEquals(bones.get(index - 1).getAsJsonObject().get("name"), bone.get("parent"));
        }
        JsonObject bone = bones.get(3).getAsJsonObject();
        JsonObject cube = bone.getAsJsonArray("cubes").get(0).getAsJsonObject();
        assertEquals(JsonParser.parseString("[-4,0,-2]"), cube.get("origin"));
        assertEquals(JsonParser.parseString("[8,8,4]"), cube.get("size"));
        assertEquals(JsonParser.parseString("[0,4,0]"), cube.get("pivot"));
        assertEquals(JsonParser.parseString("[0,-22.5,0]"), cube.get("rotation"), "Blockbench's Bedrock codec flips X and Y turns");
        assertEquals(JsonParser.parseString("{\"uv\":[0,0],\"uv_size\":[8,8]}"), cube.getAsJsonObject("uv").get("north"));
        assertEquals(JsonParser.parseString("{\"uv\":[12,10],\"uv_size\":[-8,-4]}"), cube.getAsJsonObject("uv").get("up"));
        assertEquals(90, cube.getAsJsonObject("uv").getAsJsonObject("south").get("uv_rotation").getAsInt());
        JsonObject animations = f.bedrockJson("cuboid", "animations/theatron/" + name + ".animation.json").getAsJsonObject("animations");
        // Main hand: the hold's base on the binding bone, then Java's translate, X, Y, Z and scale, one bone each.
        assertEquals(JsonParser.parseString("""
            {"theatron_item":{"position":[-3.1593,20.6037,-3.1075],"rotation":[83.6427,60.7009,-48.6056],"scale":[1,1,1]},
             "theatron_item_x":{"position":[-1,2,3],"rotation":[0,0,0],"scale":[1,1,1]},
             "theatron_item_y":{"position":[0,0,0],"rotation":[0,-90,0],"scale":[1,1,1]},
             "theatron_item_z":{"position":[0,0,0],"rotation":[0,0,0],"scale":[0.5,0.5,0.5]}}
            """), animations.getAsJsonObject("animation.theatron." + name + ".first_person_main_hand").get("bones"));
        // Off hand without a left-hand transform: Java's right-hand one, seen in a mirror.
        assertEquals(JsonParser.parseString("""
            {"theatron_item":{"position":[3.1593,20.6037,-3.1075],"rotation":[83.6427,-60.7009,48.6056],"scale":[1,1,1]},
             "theatron_item_x":{"position":[1,2,3],"rotation":[0,0,0],"scale":[1,1,1]},
             "theatron_item_y":{"position":[0,0,0],"rotation":[0,90,0],"scale":[1,1,1]},
             "theatron_item_z":{"position":[0,0,0],"rotation":[0,0,0],"scale":[0.5,0.5,0.5]}}
            """), animations.getAsJsonObject("animation.theatron." + name + ".first_person_off_hand").get("bones"));
        // No third-person transform: Java draws the model untransformed.
        JsonObject third = animations.getAsJsonObject("animation.theatron." + name + ".third_person_main_hand").getAsJsonObject("bones");
        assertEquals(JsonParser.parseString("{\"position\":[0,13,-3],\"rotation\":[90,0,0],\"scale\":[1,1,1]}"), third.get("theatron_item"));
        assertEquals(JsonParser.parseString("{\"position\":[0,0,0],\"rotation\":[0,0,0],\"scale\":[1,1,1]}"), third.get("theatron_item_z"));
        assertEquals(Set.of("first_person_main_hand", "first_person_off_hand", "third_person_main_hand", "third_person_off_hand", "head"),
            animations.keySet().stream().map(key -> key.substring(("animation.theatron." + name + ".").length())).collect(Collectors.toSet()));
        JsonObject attachable = f.bedrockJson("cuboid", "attachables/theatron/" + name + ".json")
            .getAsJsonObject("minecraft:attachable").getAsJsonObject("description");
        assertEquals("theatron:" + name, attachable.get("identifier").getAsString());
        assertEquals("entity_alphatest", attachable.getAsJsonObject("materials").get("default").getAsString());
        assertEquals("entity_alphatest_glint", attachable.getAsJsonObject("materials").get("enchanted").getAsString());
        assertEquals("textures/theatron/" + name + "_atlas", attachable.getAsJsonObject("textures").get("default").getAsString());
        assertEquals("geometry.theatron." + name, attachable.getAsJsonObject("geometry").get("default").getAsString());
        assertEquals(JsonParser.parseString("[\"controller.render.item_default\"]"), attachable.get("render_controllers"));
        assertEquals(JsonParser.parseString("""
            [{"first_person_main_hand":"context.is_first_person == 1.0 && context.item_slot == 'main_hand'"},
             {"first_person_off_hand":"context.is_first_person == 1.0 && context.item_slot == 'off_hand'"},
             {"third_person_main_hand":"context.is_first_person == 0.0 && context.item_slot == 'main_hand'"},
             {"third_person_off_hand":"context.is_first_person == 0.0 && context.item_slot == 'off_hand'"},
             {"head":"context.is_first_person == 0.0 && context.item_slot == 'head'"}]
            """), attachable.getAsJsonObject("scripts").get("animate"));
        assertEquals("animation.theatron." + name + ".head", attachable.getAsJsonObject("animations").get("head").getAsString());
        BufferedImage icon = ImageIO.read(new ByteArrayInputStream(f.bedrockEntries("cuboid").get("textures/theatron/" + name + ".png")));
        assertEquals(IconRasterizer.SIZE, icon.getWidth());
        assertEquals(IconRasterizer.SIZE, icon.getHeight());
        assertEquals(0xff, icon.getRGB(32, 32) >>> 24, "the model covers the icon's centre");
        assertEquals(0, icon.getRGB(0, 0) >>> 24, "the corners stay transparent");
        assertTrue(litShades(icon).size() >= 2, "flat per-face shading tells the faces apart");
    }

    /**
     * The calibration reference (`handheld-reference-model.json`): a 16×16 plane with vanilla `item/handheld`'s display,
     * which on Bedrock must overlap a `display_handheld` sprite of the same texture. Its animations are pinned, so the
     * hold bases change only on purpose, after that check on a real client.
     */
    @Test
    void theHandheldReferenceHoldsArePinned() throws Exception {
        Fixture f = new Fixture(temporary);
        List<CompilerInput.SourceAsset> assets = List.of(
            f.texture("theatron:reference", "texture", "layer0", null, png(16, 16, RED)),
            f.model("theatron:reference", "model", Files.readAllBytes(GOLDENS.resolve("handheld-reference-model.json"))));
        f.compile("reference", assets, List.of(resource("theatron:reference", "theatron:item/reference", "minecraft:paper", null, null)), true);
        String name = BedrockItem.name("theatron:item/reference");
        assertGolden("handheld-reference.animation.json",
            new String(f.bedrockEntries("reference").get("animations/theatron/" + name + ".animation.json"), StandardCharsets.UTF_8)
                .replace(name, "reference"));
    }

    @Test
    void aCuboidItemWornOnBedrockIsHeldAsItsIconAndWornIn3D() throws Exception {
        Fixture f = new Fixture(temporary);
        JsonObject hat = JsonParser.parseString("""
            {"minecraft:equippable":{"type":"object","value":{"slot":"head"}},
             "minecraft:max_stack_size":{"type":"integer","value":1}}
            """).getAsJsonObject();
        JsonObject glove = JsonParser.parseString("""
            {"minecraft:equippable":{"type":"object","value":{"slot":"main-hand"}},
             "minecraft:max_stack_size":{"type":"integer","value":1}}
            """).getAsJsonObject();
        byte[] cube = cube(new double[] {4, 0, 4}, new double[] {12, 4, 12});
        List<CompilerInput.SourceAsset> assets = List.of(
            f.texture("theatron:crown", "texture", "layer0", null, png(16, 16, RED)),
            f.model("theatron:crown", "model", cube),
            f.texture("theatron:glove", "texture", "layer0", null, png(16, 16, BLUE)),
            f.model("theatron:glove", "model", cube));
        CompilationResult result = f.compile("worn", assets, List.of(
            resource("theatron:crown", "theatron:item/crown", "minecraft:paper", null, hat),
            resource("theatron:glove", "theatron:item/glove", "minecraft:paper", null, glove)), true);
        assertEquals(List.of(
            new BedrockOutput.Item("theatron:crown", BedrockOutput.MAPPED_WITH_DIFFERENCES, List.of(BedrockCoverage.WORN_ICON)),
            new BedrockOutput.Item("theatron:glove", BedrockOutput.MAPPED, List.of())), result.bedrock().items());
        String name = BedrockItem.name("theatron:item/crown");
        JsonObject head = f.bedrockJson("worn", "animations/theatron/" + name + ".animation.json").getAsJsonObject("animations")
            .getAsJsonObject("animation.theatron." + name + ".head").getAsJsonObject("bones").getAsJsonObject("theatron_item");
        assertEquals(JsonParser.parseString("{\"position\":[0,19.9,0],\"rotation\":[0,0,0],\"scale\":[0.625,0.625,0.625]}"), head);
    }

    @Test
    void everyTextureOfACuboidModelIsStitchedOntoOneAtlas() throws Exception {
        Fixture f = new Fixture(temporary);
        String model = """
            {"textures":{"a":"vendor:item/a","b":"vendor:item/b"},
             "elements":[{"from":[0,0,0],"to":[8,8,8],"faces":{"north":{"texture":"#a","uv":[0,0,16,16]}}},
                         {"from":[8,0,0],"to":[16,8,8],"faces":{"north":{"texture":"#b","uv":[0,0,16,16]}}}]}
            """;
        List<CompilerInput.SourceAsset> assets = List.of(
            f.texture("theatron:totem", "a", "layer0", null, png(16, 16, RED)),
            f.texture("theatron:totem", "b", "layer1", null, png(16, 16, BLUE)),
            f.model("theatron:totem", "model", model.getBytes(StandardCharsets.UTF_8)));
        f.compile("atlas", assets, List.of(resource("theatron:totem", "theatron:item/totem", "minecraft:paper", null, null)), true);
        String name = BedrockItem.name("theatron:item/totem");
        BufferedImage atlas = ImageIO.read(new ByteArrayInputStream(f.bedrockEntries("atlas").get("textures/theatron/" + name + "_atlas.png")));
        JsonObject geometry = f.bedrockJson("atlas", "models/entity/theatron/" + name + ".geo.json").getAsJsonArray("minecraft:geometry").get(0).getAsJsonObject();
        assertEquals(atlas.getWidth(), geometry.getAsJsonObject("description").get("texture_width").getAsInt());
        assertEquals(atlas.getHeight(), geometry.getAsJsonObject("description").get("texture_height").getAsInt());
        JsonArray cubes = geometry.getAsJsonArray("bones").get(3).getAsJsonObject().getAsJsonArray("cubes");
        for (int index = 0; index < 2; index++) {
            JsonArray uv = cubes.get(index).getAsJsonObject().getAsJsonObject("uv").getAsJsonObject("north").getAsJsonArray("uv");
            assertEquals(index == 0 ? RED : BLUE, atlas.getRGB(uv.get(0).getAsInt(), uv.get(1).getAsInt()));
        }
    }

    @Test
    void aModelOfAnySizeIsHeldIn3D() throws Exception {
        Fixture f = new Fixture(temporary);
        List<CompilerInput.SourceAsset> assets = List.of(
            f.texture("theatron:banner", "texture", "layer0", null, png(16, 16, RED)),
            f.model("theatron:banner", "model", cube(new double[] {-16, 0, 7}, new double[] {32, 16, 9})));
        CompilationResult result = f.compile("large", assets, List.of(resource("theatron:banner", "theatron:item/banner", "minecraft:paper", null, null)), true);
        assertEquals(new BedrockOutput.Item("theatron:banner", BedrockOutput.MAPPED, List.of()), result.bedrock().items().get(0));
        String name = BedrockItem.name("theatron:item/banner");
        Map<String, byte[]> entries = f.bedrockEntries("large");
        assertNotNull(entries.get("attachables/theatron/" + name + ".json"));
        assertNotNull(entries.get("models/entity/theatron/" + name + ".geo.json"));
    }

    @Test
    void translatedComponentsKeepTheirJavaShapeAndOnlyAWearableItemKeepsItsEquippable() throws Exception {
        Fixture f = new Fixture(temporary);
        JsonObject components = JsonParser.parseString("""
            {"minecraft:consumable":{"type":"object","value":{"consumeSeconds":1.6,"animation":"drink","sound":"minecraft:entity.generic.drink","particles":true,"effects":[]}},
             "minecraft:food":{"type":"object","value":{"nutrition":4,"saturation":1.5}},
             "minecraft:use_cooldown":{"type":"object","value":{"seconds":2,"group":"theatron:energy"}},
             "minecraft:tool":{"type":"object","value":{"defaultMiningSpeed":1,"damagePerBlock":1,"rules":[{"blocks":["minecraft:stone"],"tags":["minecraft:logs"],"speed":8,"correctForDrops":true}]}},
             "minecraft:enchantable":{"type":"integer","value":10},
             "minecraft:enchantment_glint_override":{"type":"boolean","value":true},
             "minecraft:repairable":{"type":"object","value":{"materials":["minecraft:iron_ingot"]}},
             "minecraft:equippable":{"type":"object","value":{"slot":"head"}},
             "minecraft:rarity":{"type":"namespaced-key","value":"minecraft:epic"},
             "minecraft:attribute_modifiers":{"type":"list","value":[]}}
            """).getAsJsonObject();
        JsonObject wearable = components.deepCopy();
        wearable.add("minecraft:max_stack_size", JsonParser.parseString("{\"type\":\"integer\",\"value\":1}"));
        List<CompilerInput.SourceAsset> assets = List.of(
            f.texture("theatron:can", "texture", "layer0", null, png(16, 16, RED)),
            f.texture("theatron:helmet", "texture", "layer0", null, png(16, 16, BLUE)));
        CompilationResult result = f.compile("components", assets, List.of(
            resource("theatron:can", "theatron:item/can", "minecraft:paper", null, components),
            resource("theatron:helmet", "theatron:item/helmet", "minecraft:paper", null, wearable)), true);
        assertEquals(List.of(
            new BedrockOutput.Item("theatron:can", BedrockOutput.MAPPED_WITH_DIFFERENCES, List.of(BedrockCoverage.NOT_WEARABLE)),
            new BedrockOutput.Item("theatron:helmet", BedrockOutput.MAPPED, List.of())), result.bedrock().items());
        JsonArray definitions = f.mappings("components").getAsJsonObject("items").getAsJsonArray("minecraft:paper");
        JsonObject can = definition(definitions, "theatron:" + BedrockItem.name("theatron:item/can")).getAsJsonObject("components");
        assertEquals(JsonParser.parseString("""
            {"minecraft:consumable":{"consume_seconds":1.6,"animation":"drink"},
             "minecraft:enchantable":{"value":10},
             "minecraft:enchantment_glint_override":true,
             "minecraft:food":{"nutrition":4,"saturation":1.5,"can_always_eat":false},
             "minecraft:repairable":{"items":["minecraft:iron_ingot"]},
             "minecraft:tool":{"rules":[{"blocks":["minecraft:stone"],"speed":8,"correct_for_drops":true},
                                        {"blocks":"#minecraft:logs","speed":8,"correct_for_drops":true}],
                               "default_mining_speed":1,"damage_per_block":1},
             "minecraft:use_cooldown":{"seconds":2,"cooldown_group":"theatron:energy"}}
            """), can);
        JsonObject helmet = definition(definitions, "theatron:" + BedrockItem.name("theatron:item/helmet")).getAsJsonObject("components");
        assertEquals(JsonParser.parseString("{\"slot\":\"head\"}"), helmet.get("minecraft:equippable"));
        assertEquals(1, helmet.get("minecraft:max_stack_size").getAsInt());
    }

    /** Resolution is no difference a player notices in play (ADR-0152 §6): textures too large for one atlas never skip an Item. */
    @Test
    void texturesTooLargeForOneAtlasAreAllScaledDownAlikeAndTheUvsFollow() throws Exception {
        Fixture f = new Fixture(temporary);
        String model = """
            {"textures":{"a":"vendor:item/a","b":"vendor:item/b"},
             "elements":[{"from":[0,0,0],"to":[8,8,8],"faces":{"north":{"texture":"#a","uv":[0,0,16,16]}}},
                         {"from":[8,0,0],"to":[16,8,8],"faces":{"north":{"texture":"#b","uv":[0,0,16,16]}}}]}
            """;
        List<CompilerInput.SourceAsset> assets = List.of(
            f.texture("theatron:banner", "a", "layer0", null, png(2 * BedrockGeometry.MAX_ATLAS_SIDE, 2, RED)),
            f.texture("theatron:banner", "b", "layer1", null, png(16, 16, BLUE)),
            f.model("theatron:banner", "model", model.getBytes(StandardCharsets.UTF_8)));
        CompilationResult result = f.compile("scaled", assets, List.of(resource("theatron:banner", "theatron:item/banner", "minecraft:paper", null, null)), true);
        assertEquals(List.of(new BedrockOutput.Item("theatron:banner", BedrockOutput.MAPPED, List.of())), result.bedrock().items());
        String name = BedrockItem.name("theatron:item/banner");
        BufferedImage atlas = ImageIO.read(new ByteArrayInputStream(f.bedrockEntries("scaled").get("textures/theatron/" + name + "_atlas.png")));
        assertEquals(BedrockGeometry.MAX_ATLAS_SIDE, atlas.getWidth());
        assertEquals(1 + 8, atlas.getHeight(), "both textures halved: 4096×1 above 8×8");
        JsonObject geometry = f.bedrockJson("scaled", "models/entity/theatron/" + name + ".geo.json").getAsJsonArray("minecraft:geometry").get(0).getAsJsonObject();
        assertEquals(atlas.getWidth(), geometry.getAsJsonObject("description").get("texture_width").getAsInt());
        assertEquals(atlas.getHeight(), geometry.getAsJsonObject("description").get("texture_height").getAsInt());
        JsonArray cubes = geometry.getAsJsonArray("bones").get(3).getAsJsonObject().getAsJsonArray("cubes");
        assertEquals(JsonParser.parseString("{\"uv\":[0,0],\"uv_size\":[4096,1]}"), cubes.get(0).getAsJsonObject().getAsJsonObject("uv").get("north"));
        assertEquals(JsonParser.parseString("{\"uv\":[0,1],\"uv_size\":[8,8]}"), cubes.get(1).getAsJsonObject().getAsJsonObject("uv").get("north"));
        assertEquals(RED, atlas.getRGB(0, 0));
        assertEquals(RED, atlas.getRGB(4095, 0));
        assertEquals(BLUE, atlas.getRGB(0, 1));
        assertEquals(BLUE, atlas.getRGB(7, 8));
    }

    /** Java's `item/generated` draws nothing without a `layer0`; the Bedrock icon is as empty, and the Item still mapped. */
    @Test
    void anItemWithoutATextureIsMappedWithAnEmptyIcon() throws Exception {
        Fixture f = new Fixture(temporary);
        CompilationResult result = f.compile("bare", List.of(), List.of(resource("theatron:ghost", "theatron:item/ghost", "minecraft:paper", null, null)), true);
        assertEquals(List.of(new BedrockOutput.Item("theatron:ghost", BedrockOutput.MAPPED, List.of())), result.bedrock().items());
        BufferedImage icon = ImageIO.read(new ByteArrayInputStream(f.bedrockEntries("bare").get("textures/theatron/" + BedrockItem.name("theatron:item/ghost") + ".png")));
        for (int y = 0; y < icon.getHeight(); y++) {
            for (int x = 0; x < icon.getWidth(); x++) assertEquals(0, icon.getRGB(x, y) >>> 24);
        }
    }

    @Test
    void anUnreadableTextureSkipsItsItemWithTheReasonAndTheOthersAreMapped() throws Exception {
        Fixture f = new Fixture(temporary);
        byte[] cube = cube(new double[] {4, 0, 4}, new double[] {12, 12, 12});
        List<CompilerInput.SourceAsset> assets = List.of(
            f.texture("theatron:broken", "texture", "layer0", null, "not a png".getBytes(StandardCharsets.UTF_8)),
            f.model("theatron:broken", "model", cube),
            f.texture("theatron:fine", "texture", "layer0", null, png(16, 16, GREEN)),
            f.model("theatron:fine", "model", cube));
        CompilationResult result = f.compile("skipped", assets, List.of(
            resource("theatron:broken", "theatron:item/broken", "minecraft:paper", null, null),
            resource("theatron:fine", "theatron:item/fine", "minecraft:paper", null, null)), true);
        assertEquals(List.of(
            new BedrockOutput.Item("theatron:broken", BedrockOutput.SKIPPED, List.of(BedrockGeometry.UNREADABLE_TEXTURE)),
            new BedrockOutput.Item("theatron:fine", BedrockOutput.MAPPED, List.of())), result.bedrock().items());
        JsonArray definitions = f.mappings("skipped").getAsJsonObject("items").getAsJsonArray("minecraft:paper");
        assertEquals(List.of("theatron:" + BedrockItem.name("theatron:item/fine")),
            StreamSupport.stream(definitions.spliterator(), false).map(d -> d.getAsJsonObject().get("bedrock_identifier").getAsString()).toList());
        assertTrue(f.bedrockEntries("skipped").keySet().stream().noneMatch(path -> path.contains(BedrockItem.name("theatron:item/broken"))));
    }

    @Test
    void theBedrockPackIsTheSameBytesWhateverTheOrderOrTheTimeZone() throws Exception {
        Fixture f = new Fixture(temporary);
        List<CompilerInput.SourceAsset> assets = new ArrayList<>(List.of(
            f.texture("theatron:lantern", "texture", "layer0", null, png(16, 16, RED)),
            f.model("theatron:lantern", "model", cube(new double[] {4, 0, 4}, new double[] {12, 12, 12})),
            f.texture("theatron:badge", "texture", "layer0", null, png(16, 16, BLUE))));
        List<CompilerInput.RuntimeResource> resources = new ArrayList<>(List.of(
            resource("theatron:lantern", "theatron:item/lantern", "minecraft:paper", null, null),
            resource("theatron:badge", "theatron:item/badge", "minecraft:stick", null, null)));
        java.util.TimeZone previous = java.util.TimeZone.getDefault();
        try {
            CompilationResult expected = null;
            int build = 0;
            for (String zone : List.of("UTC", "Europe/Rome", "America/Los_Angeles", "Pacific/Kiritimati")) {
                java.util.TimeZone.setDefault(java.util.TimeZone.getTimeZone(zone));
                Collections.reverse(assets);
                Collections.reverse(resources);
                CompilationResult result = f.compile("zone" + build++, assets, resources, true);
                if (expected == null) expected = result;
                else {
                    assertEquals(expected.bedrock(), result.bedrock(), zone);
                    assertArrayEquals(Files.readAllBytes(temporary.resolve("zone0").resolve(BedrockPack.PACK_FILE)),
                        Files.readAllBytes(temporary.resolve("zone" + (build - 1)).resolve(BedrockPack.PACK_FILE)), zone);
                    assertArrayEquals(Files.readAllBytes(temporary.resolve("zone0").resolve(BedrockPack.MAPPINGS_FILE)),
                        Files.readAllBytes(temporary.resolve("zone" + (build - 1)).resolve(BedrockPack.MAPPINGS_FILE)), zone);
                }
            }
        } finally {
            java.util.TimeZone.setDefault(previous);
        }
    }

    @Test
    void aBedrockFailureLeavesTheJavaPackAndTheCommandUntouched() throws Exception {
        Fixture f = new Fixture(temporary);
        List<CompilerInput.SourceAsset> assets = List.of(f.texture("theatron:wand", "texture", "layer0", null, png(16, 16, RED)));
        List<CompilerInput.RuntimeResource> resources = List.of(resource("theatron:wand", "theatron:item/wand", "minecraft:paper", null, null));
        Path java = f.cli("java", assets, resources, false);
        Path blocked = Files.createDirectories(temporary.resolve("blocked"));
        // The pack's destination is taken by a directory the compiler cannot replace.
        Files.writeString(Files.createDirectories(blocked.resolve(BedrockPack.PACK_FILE)).resolve("occupant"), "x");
        Path failed = f.cli("blocked", assets, resources, true);
        assertArrayEquals(Files.readAllBytes(java.resolve("pack.zip")), Files.readAllBytes(failed.resolve("pack.zip")));
        JsonObject output = JsonParser.parseString(Files.readString(failed.resolve("result.json"))).getAsJsonObject().getAsJsonObject("bedrock");
        assertTrue(output.get("pack").isJsonNull());
        assertEquals(0, output.getAsJsonArray("items").size());
        assertTrue(output.get("failure").getAsString().startsWith("The Bedrock Pack could not be built"));
        assertFalse(Files.exists(failed.resolve(BedrockPack.MAPPINGS_FILE)));
    }

    /** An `Error` is caught at the Bedrock half's edge: here a StackOverflowError from a corrupt component nested a million deep. */
    @Test
    void anErrorInTheBedrockHalfFailsOnlyTheBedrockPack() throws Exception {
        Fixture f = new Fixture(temporary);
        JsonArray nested = new JsonArray();
        JsonArray innermost = nested;
        for (int depth = 0; depth < 1_000_000; depth++) {
            JsonArray next = new JsonArray(1);
            innermost.add(next);
            innermost = next;
        }
        JsonObject maxDamage = new JsonObject();
        maxDamage.addProperty("type", "integer");
        maxDamage.add("value", nested);
        JsonObject components = new JsonObject();
        components.add("minecraft:max_damage", maxDamage);
        List<CompilerInput.SourceAsset> assets = List.of(f.texture("theatron:wand", "texture", "layer0", null, png(16, 16, RED)));
        List<CompilerInput.RuntimeResource> resources = List.of(resource("theatron:wand", "theatron:item/wand", "minecraft:paper", null, components));
        CompilationResult java = f.compile("java", assets, resources, false);
        CompilationResult failed = f.compile("error", assets, resources, true);
        assertEquals(BedrockOutput.failed("The Bedrock Pack could not be built: StackOverflowError"), failed.bedrock());
        assertEquals(java.artifactSha256(), failed.artifactSha256());
        assertEquals(java.entries(), failed.entries());
        assertArrayEquals(Files.readAllBytes(temporary.resolve("java").resolve("pack.zip")), Files.readAllBytes(temporary.resolve("error").resolve("pack.zip")));
        assertFalse(Files.exists(temporary.resolve("error").resolve(BedrockPack.PACK_FILE)));
        assertFalse(Files.exists(temporary.resolve("error").resolve(BedrockPack.MAPPINGS_FILE)));
    }

    @Test
    void aBedrockHalfPastItsDeadlineFailsWholeAndWritesNothing() throws Exception {
        CompiledItem.Model model = new CompiledItem.Model(
            JsonParser.parseString("{\"parent\":\"minecraft:item/generated\",\"textures\":{\"layer0\":\"theatron:item/wand\"}}").getAsJsonObject(),
            List.of(new CompiledItem.Layer("theatron:item/wand", png(16, 16, RED))));
        CompiledItem item = new CompiledItem("theatron:wand", "theatron:item/wand", "minecraft:paper", null, new JsonObject(), model, List.of());
        Path output = Files.createDirectories(temporary.resolve("late"));
        assertEquals(BedrockOutput.failed("The Bedrock Pack could not be built: " + BedrockPack.TOOK_TOO_LONG),
            BedrockPack.build(List.of(item), null, output, Instant.now().minusSeconds(1)));
        try (var files = Files.list(output)) {
            assertEquals(List.of(), files.toList());
        }
    }

    /**
     * Every layer of a model is read at once for its icon: 32 layers of 2048 px would take 512 MB decoded. The compile,
     * run as the worker runs it, holds them subsampled within a 256 MB heap.
     */
    @Test
    void aModelOfManyLargeTexturesIsConvertedWithinASmallHeap() throws Exception {
        Fixture f = new Fixture(temporary);
        byte[] large = png(2048, 2048, RED);
        List<CompilerInput.SourceAsset> assets = new ArrayList<>();
        JsonObject textures = new JsonObject();
        JsonArray elements = new JsonArray();
        for (int layer = 0; layer < 32; layer++) {
            assets.add(f.texture("theatron:lantern", "texture" + layer, "layer" + layer, null, tagged(large, "layer" + layer)));
            textures.addProperty("t" + layer, "vendor:item/t" + layer);
            elements.add(JsonParser.parseString("{\"from\":[4,0,4],\"to\":[12,12,12],\"faces\":{\"north\":{\"texture\":\"#t" + layer + "\"}}}"));
        }
        JsonObject model = new JsonObject();
        model.add("textures", textures);
        model.add("elements", elements);
        assets.add(f.model("theatron:lantern", "model", model.toString().getBytes(StandardCharsets.UTF_8)));
        Path input = temporary.resolve("large-input.json");
        Files.writeString(input, new Gson().toJson(f.input(assets, List.of(resource("theatron:lantern", "theatron:item/lantern", "minecraft:paper", null, null)), true)));
        Path output = Files.createDirectories(temporary.resolve("large"));
        Process compiler = new ProcessBuilder(ProcessHandle.current().info().command().orElseThrow(), "-Xmx256m", "-XX:+ExitOnOutOfMemoryError",
            "-cp", System.getProperty("java.class.path"), CompilerMain.class.getName(), input.toString(), f.sources.toString(), output.toString())
            .redirectErrorStream(true).start();
        String log = new String(compiler.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        assertEquals(0, compiler.waitFor(), log);
        JsonObject bedrock = JsonParser.parseString(Files.readString(output.resolve("result.json"))).getAsJsonObject().getAsJsonObject("bedrock");
        assertEquals(BedrockOutput.MAPPED, bedrock.getAsJsonArray("items").get(0).getAsJsonObject().get("outcome").getAsString());
        String name = BedrockItem.name("theatron:item/lantern");
        BufferedImage icon = ImageIO.read(new ByteArrayInputStream(f.bedrockEntries("large").get("textures/theatron/" + name + ".png")));
        assertEquals(IconRasterizer.SIZE, icon.getWidth());
    }

    /** The same pixels under another name: a text chunk after the header, so every texture is its own source. */
    private static byte[] tagged(byte[] png, String tag) throws Exception {
        byte[] text = ("Comment\0" + tag).getBytes(StandardCharsets.ISO_8859_1);
        java.util.zip.CRC32 crc = new java.util.zip.CRC32();
        crc.update("tEXt".getBytes(StandardCharsets.US_ASCII));
        crc.update(text);
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        int header = 8 + 25;
        bytes.write(png, 0, header);
        bytes.write(java.nio.ByteBuffer.allocate(4).putInt(text.length).array());
        bytes.write("tEXt".getBytes(StandardCharsets.US_ASCII));
        bytes.write(text);
        bytes.write(java.nio.ByteBuffer.allocate(4).putInt((int) crc.getValue()).array());
        bytes.write(png, header, png.length - header);
        return bytes.toByteArray();
    }

    /** The longest presentation key and variant name still give paths under 80 characters and a non-vanilla identifier. */
    @Test
    void identifiersAreStableOutsideTheMinecraftNamespaceAndPathsStayUnder80Characters() throws Exception {
        Fixture f = new Fixture(temporary);
        String namespace = "minecraft", path = "item/" + "p".repeat(96);
        String key = namespace + ":" + "k".repeat(96);
        List<CompilerInput.SourceAsset> assets = new ArrayList<>();
        assets.add(f.texture(key, "texture", "layer0", null, png(16, 16, RED)));
        assets.add(f.model(key, "model", cube(new double[] {4, 0, 4}, new double[] {12, 12, 12})));
        JsonArray variants = new JsonArray();
        for (int index = 0; index < ItemVariants.LIMIT; index++) {
            JsonObject variant = new JsonObject();
            variant.addProperty("state", "damaged");
            variant.addProperty("index", index);
            variant.addProperty("model", "damaged_" + index);
            variants.add(variant);
            assets.add(f.model(key, "damaged_" + index, cube(new double[] {4, 0, 4}, new double[] {12, 12, 12})));
            assets.add(f.texture(key, "damaged_" + index + "_texture", "layer0", "damaged_" + index, png(16, 16, BLUE)));
        }
        f.compile("long", assets, List.of(resource(key, namespace + ":" + path, "minecraft:diamond_sword", variants, null)), true);
        assertTrue(f.bedrockEntries("long").containsKey("animations/theatron/" + BedrockItem.name(namespace + ":" + path) + "_damaged_15.animation.json"));
        assertPathsAndIdentifiers(f, "long");
    }

    private static void assertPathsAndIdentifiers(Fixture f, String build) throws Exception {
        for (String entry : f.bedrockEntries(build).keySet()) assertTrue(entry.length() < 80, entry);
        for (var carrier : f.mappings(build).getAsJsonObject("items").entrySet()) {
            for (JsonElement definition : carrier.getValue().getAsJsonArray()) {
                assertFalse(definition.getAsJsonObject().get("bedrock_identifier").getAsString().startsWith("minecraft:"));
            }
        }
    }

    private static void assertGolden(String name, String actual) throws Exception {
        Path golden = GOLDENS.resolve(name);
        if (!Files.exists(golden)) throw new AssertionError("missing golden " + name + "; actual:\n" + actual);
        assertEquals(Files.readString(golden), actual, name);
    }

    private static JsonObject definition(JsonArray definitions, String identifier) {
        for (JsonElement definition : definitions) {
            if (definition.getAsJsonObject().get("bedrock_identifier").getAsString().equals(identifier)) return definition.getAsJsonObject();
        }
        throw new AssertionError("no definition " + identifier);
    }

    private static JsonObject options(JsonArray definitions, String identifier) {
        return definition(definitions, identifier).getAsJsonObject("bedrock_options");
    }

    private static Set<Integer> litShades(BufferedImage icon) {
        Set<Integer> shades = new java.util.HashSet<>();
        for (int y = 0; y < icon.getHeight(); y++) {
            for (int x = 0; x < icon.getWidth(); x++) if (icon.getRGB(x, y) >>> 24 == 0xff) shades.add(icon.getRGB(x, y));
        }
        return shades;
    }

    private record Family(String key, String presentation, String material, String[][] variants, List<String> reasons) {
        static Family of(String name) {
            return switch (name) {
                case "bow" -> new Family("theatron:bow", "theatron:item/bow", "minecraft:bow",
                    new String[][] {{"pulling", "0"}, {"pulling", "1"}, {"pulling", "2"}}, List.of(BedrockCoverage.PULLING));
                case "crossbow" -> new Family("theatron:gun", "theatron:item/gun", "minecraft:crossbow",
                    new String[][] {{"pulling", "0"}, {"pulling", "1"}, {"pulling", "2"}, {"charged", null}, {"firework", null}},
                    List.of(BedrockCoverage.PULLING));
                case "crossbow-charged-only" -> new Family("theatron:gun", "theatron:item/gun", "minecraft:crossbow",
                    new String[][] {{"charged", null}}, List.of());
                case "shield" -> new Family("theatron:buckler", "theatron:item/buckler", "minecraft:shield",
                    new String[][] {{"blocking", null}}, List.of(BedrockCoverage.BLOCKING));
                case "fishing_rod" -> new Family("theatron:rod", "theatron:item/rod", "minecraft:fishing_rod",
                    new String[][] {{"cast", null}}, List.of());
                case "damaged" -> new Family("theatron:blade", "theatron:item/blade", "minecraft:diamond_sword",
                    new String[][] {{"damaged", "0"}, {"damaged", "1"}, {"damaged", "2"}, {"damaged", "3"}}, List.of());
                case "furniture-storage-open" -> new Family("theatron:chest", "theatron:item/chest", "minecraft:paper",
                    new String[][] {{ItemVariants.STORAGE_OPEN, null}}, List.of());
                default -> throw new IllegalArgumentException(name);
            };
        }
    }

    private static CompilerInput.RuntimeResource resource(String key, String presentationKey, String material, JsonArray variants,
                                                          JsonObject components) {
        JsonObject body = new JsonObject();
        body.addProperty("presentationInputHash", PRESENTATION_HASH);
        JsonObject presentation = new JsonObject();
        presentation.addProperty("key", presentationKey);
        presentation.addProperty("name", "<gold>Item</gold>");
        if (variants != null) presentation.add("variants", variants);
        body.add("presentation", presentation);
        JsonObject carrier = new JsonObject();
        carrier.addProperty("material", material);
        body.add("carrier", carrier);
        if (components != null) body.add("dataComponents", components);
        return new CompilerInput.RuntimeResource(key, "theatron:content.item", 1, body, List.of("content"), List.of());
    }

    /** One cuboid whose six faces use the model's one texture. */
    private static byte[] cube(double[] from, double[] to) {
        JsonObject faces = new JsonObject();
        for (String face : List.of("north", "south", "east", "west", "up", "down")) {
            JsonObject entry = new JsonObject();
            entry.addProperty("texture", "#body");
            faces.add(face, entry);
        }
        JsonObject element = new JsonObject();
        element.add("from", new Gson().toJsonTree(from));
        element.add("to", new Gson().toJsonTree(to));
        element.add("faces", faces);
        JsonArray elements = new JsonArray();
        elements.add(element);
        JsonObject textures = new JsonObject();
        textures.addProperty("body", "vendor:item/body");
        JsonObject model = new JsonObject();
        model.add("textures", textures);
        model.add("elements", elements);
        return model.toString().getBytes(StandardCharsets.UTF_8);
    }

    private static byte[] png(int width, int height, int argb) throws Exception {
        int[] pixels = new int[width * height];
        java.util.Arrays.fill(pixels, argb);
        return Png.encode(width, height, pixels);
    }

    private static JsonObject contract() throws Exception {
        return JsonParser.parseString(Files.readString(Path.of("../../packages/shared-types/fixtures/bedrock-coverage/contract.json"))).getAsJsonObject();
    }

    private static List<String> strings(JsonArray array) {
        return StreamSupport.stream(array.spliterator(), false).map(JsonElement::getAsString).toList();
    }

    private static String hash(byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }

    private static final class Fixture {
        final Path root;
        final Path sources;

        Fixture(Path root) throws Exception {
            this.root = root;
            this.sources = Files.createDirectories(root.resolve("sources"));
        }

        CompilerInput.SourceAsset texture(String owner, String bindingId, String slot, String forModel, byte[] bytes) throws Exception {
            String hash = source(bytes);
            return new CompilerInput.SourceAsset(owner, bindingId, "texture", hash, bytes.length, "image/png", "private/" + bindingId, null, slot, forModel);
        }

        CompilerInput.SourceAsset model(String owner, String bindingId, byte[] bytes) throws Exception {
            String hash = source(bytes);
            return new CompilerInput.SourceAsset(owner, bindingId, "model", hash, bytes.length, "application/json", "private/" + bindingId, null, null, null);
        }

        private String source(byte[] bytes) throws Exception {
            String hash = hash(bytes);
            Files.write(sources.resolve(hash), bytes);
            return hash;
        }

        CompilerInput input(List<CompilerInput.SourceAsset> assets, List<CompilerInput.RuntimeResource> resources, boolean bedrock) {
            return new CompilerInput(1, "paper-1.21.4", "resource-pack-compiler-v8", PRESENTATION_HASH, MODULE_PLAN_HASH, "optional",
                resources, List.of(), assets, List.of(), bedrock);
        }

        CompilationResult compile(String name, List<CompilerInput.SourceAsset> assets, List<CompilerInput.RuntimeResource> resources,
                                  boolean bedrock) throws Exception {
            return new ResourcePackCompiler().compile(input(assets, resources, bedrock), sources, Files.createDirectories(root.resolve(name)));
        }

        /** Through the command boundary, as the build worker runs it; returns the output directory. */
        Path cli(String name, List<CompilerInput.SourceAsset> assets, List<CompilerInput.RuntimeResource> resources, boolean bedrock)
            throws Exception {
            Path output = Files.createDirectories(root.resolve(name));
            Path inputFile = root.resolve(name + "-input.json");
            Files.writeString(inputFile, new Gson().toJson(input(assets, resources, bedrock)), StandardCharsets.UTF_8);
            ByteArrayOutputStream error = new ByteArrayOutputStream();
            int status = CompilerMain.run(new String[] {inputFile.toString(), sources.toString(), output.toString()},
                new PrintStream(error, true, StandardCharsets.UTF_8));
            assertEquals(0, status, error.toString(StandardCharsets.UTF_8));
            return output;
        }

        Map<String, byte[]> bedrockEntries(String name) throws Exception {
            Map<String, byte[]> entries = new TreeMap<>();
            try (ZipFile zip = new ZipFile(root.resolve(name).resolve(BedrockPack.PACK_FILE).toFile())) {
                for (var entry : Collections.list(zip.entries())) entries.put(entry.getName(), zip.getInputStream(entry).readAllBytes());
            }
            return entries;
        }

        JsonObject bedrockJson(String name, String path) throws Exception {
            byte[] bytes = bedrockEntries(name).get(path);
            assertNotNull(bytes, path);
            return JsonParser.parseString(new String(bytes, StandardCharsets.UTF_8)).getAsJsonObject();
        }

        JsonObject mappings(String name) throws Exception {
            return JsonParser.parseString(Files.readString(root.resolve(name).resolve(BedrockPack.MAPPINGS_FILE))).getAsJsonObject();
        }
    }
}
