package com.apeyron.theatron.packcompiler;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.StreamSupport;
import java.util.zip.ZipFile;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** Presentation Variants (ADR-0138, Sprint 182): per-variant models and the carrier family's selector tree. */
final class ItemVariantsCompilerTest {
    private static final String PRESENTATION_HASH = "a".repeat(64);
    private static final String MODULE_PLAN_HASH = "b".repeat(64);
    private static final Path GOLDENS = Path.of("src/test/resources/item-variants");

    @TempDir Path temporary;

    /**
     * The no-bump proof: an Item without variants (geometric model with two textures, plus a generated one) compiles
     * to the exact bytes `resource-pack-compiler-v7` produced before variants existed. The golden was recorded on the
     * unchanged compiler; a change here means the compiler version must move, which Sprint 182 forbids.
     */
    /** The one pin both languages read: shared-types' contract fixture (`item-presentation-variants-contract.test.ts` is its twin). */
    @Test
    void variantConstantsMatchTheSharedContractFixture() throws Exception {
        JsonObject contract = JsonParser.parseString(Files.readString(
            Path.of("../../packages/shared-types/fixtures/item-presentation-variants/contract.json"))).getAsJsonObject();
        assertEquals(contract.get("limit").getAsInt(), ItemVariants.LIMIT);
        assertEquals(set(contract.getAsJsonArray("states")), ItemVariants.STATES);
        assertEquals(set(contract.getAsJsonArray("ordered")), ItemVariants.ORDERED);
        assertEquals(set(contract.getAsJsonArray("using")), ItemVariants.USING);
        assertEquals(contract.getAsJsonObject("storageOpen").get("state").getAsString(), ItemVariants.STORAGE_OPEN);
        assertEquals(contract.getAsJsonObject("storageOpen").get("string").getAsString(), ItemVariants.STORAGE_OPEN_STRING);
        assertEquals(set(contract.getAsJsonArray("parents")), ItemModel.PARENTS);
    }

    private static Set<String> set(JsonArray array) {
        return StreamSupport.stream(array.spliterator(), false).map(com.google.gson.JsonElement::getAsString)
            .collect(java.util.stream.Collectors.toUnmodifiableSet());
    }

    @Test
    void itemWithoutVariantsCompilesByteIdenticalToTheV7Golden() throws Exception {
        Fixture f = new Fixture(temporary);
        List<CompilerInput.SourceAsset> assets = new ArrayList<>();
        assets.add(f.texture("theatron:wand", "body", "layer0", null, "wand-body"));
        assets.add(f.texture("theatron:wand", "overlay", "layer1", null, "wand-overlay"));
        assets.add(f.model("theatron:wand", "model", null, geometric(2)));
        assets.add(f.texture("theatron:token", "texture", "layer0", null, "token"));
        List<CompilerInput.RuntimeResource> resources = resources(
            resource("theatron:wand", "theatron:item/wand", "minecraft:paper", null),
            resource("theatron:token", "theatron:item/token", "minecraft:paper", null));
        CompilationResult result = f.compile(assets, resources, "v7");
        Map<String, String> actual = new TreeMap<>();
        for (CompilationResult.Entry entry : result.entries()) actual.put(entry.path(), entry.sha256());
        actual.put("pack.zip", result.artifactSha256());
        String rendered = actual.entrySet().stream().map(entry -> entry.getKey() + " " + entry.getValue() + "\n").reduce("", String::concat);
        Path golden = GOLDENS.resolve("v7-golden.txt");
        if (!Files.exists(golden)) throw new AssertionError("missing golden; actual:\n" + rendered);
        assertEquals(Files.readString(golden), rendered);
    }

    /** One family per fixture, hand-written from the vanilla 1.21.4 definitions; the emitted bytes match exactly. */
    @ParameterizedTest
    @ValueSource(strings = {"bow", "crossbow", "crossbow-charged-only", "shield", "fishing_rod", "damaged", "bow-damaged", "shield-damaged"})
    void eachFamilyEmitsItsSelectorTreeByteExact(String family) throws Exception {
        Fixture f = new Fixture(temporary);
        Family spec = Family.of(family);
        List<CompilerInput.SourceAsset> assets = new ArrayList<>();
        assets.add(f.texture(spec.key, "texture", "layer0", null, "base"));
        assets.add(f.model(spec.key, "model", null, geometric(1)));
        JsonArray variants = new JsonArray();
        for (String[] variant : spec.variants) {
            String modelId = variant[1] == null ? variant[0] : variant[0] + "_" + variant[1];
            JsonObject entry = new JsonObject();
            entry.addProperty("state", variant[0]);
            if (variant[1] != null) entry.addProperty("index", Integer.parseInt(variant[1]));
            entry.addProperty("model", modelId);
            variants.add(entry);
            assets.add(f.model(spec.key, modelId, null, geometric(1)));
            assets.add(f.texture(spec.key, modelId + "_texture", "layer0", modelId, modelId));
        }
        f.compile(assets, resources(resource(spec.key, spec.presentation, spec.material, variants)), family);
        String path = "assets/theatron/items/" + spec.presentation.substring("theatron:".length()) + ".json";
        assertArrayEquals(Files.readAllBytes(GOLDENS.resolve(family + ".json")), f.entry(family, path), family);
        for (String[] variant : spec.variants) {
            String modelId = variant[1] == null ? variant[0] : variant[0] + "_" + variant[1];
            String folder = spec.presentation.substring("theatron:".length()) + "/" + modelId;
            assertNotNull(f.entry(family, "assets/theatron/models/" + folder + ".json"), folder);
            assertNotNull(f.entry(family, "assets/theatron/textures/" + folder + ".png"), folder);
        }
    }

    @Test
    void variantModelsGetTheirOwnLayerNumberingAndTextureSet() throws Exception {
        Fixture f = new Fixture(temporary);
        List<CompilerInput.SourceAsset> assets = new ArrayList<>();
        assets.add(f.texture("theatron:gun", "texture", "layer0", null, "base-body"));
        assets.add(f.model("theatron:gun", "model", null, geometric(1)));
        assets.add(f.model("theatron:gun", "charged", null, geometric(2)));
        assets.add(f.texture("theatron:gun", "charged_cartridge", "layer1", "charged", "cartridge"));
        assets.add(f.texture("theatron:gun", "charged_body", "layer0", "charged", "charged-body"));
        JsonArray variants = new JsonArray();
        JsonObject charged = new JsonObject();
        charged.addProperty("state", "charged");
        charged.addProperty("model", "charged");
        variants.add(charged);
        f.compile(assets, resources(resource("theatron:gun", "theatron:item/gun", "minecraft:crossbow", variants)), "gun");
        JsonObject base = f.json("gun", "assets/theatron/models/item/gun.json");
        assertEquals("theatron:item/gun", base.getAsJsonObject("textures").get("layer0").getAsString());
        assertNull(base.getAsJsonObject("textures").get("layer1"));
        JsonObject variant = f.json("gun", "assets/theatron/models/item/gun/charged.json");
        assertEquals("theatron:item/gun/charged", variant.getAsJsonObject("textures").get("layer0").getAsString());
        assertEquals("theatron:item/gun/charged_layer1", variant.getAsJsonObject("textures").get("layer1").getAsString());
        assertEquals("theatron:item/gun/charged", variant.getAsJsonObject("textures").get("particle").getAsString());
        assertEquals("#layer1", variant.getAsJsonArray("elements").get(1).getAsJsonObject()
            .getAsJsonObject("faces").getAsJsonObject("north").get("texture").getAsString());
        assertArrayEquals("png:charged-body".getBytes(StandardCharsets.UTF_8), f.entry("gun", "assets/theatron/textures/item/gun/charged.png"));
        assertArrayEquals("png:cartridge".getBytes(StandardCharsets.UTF_8), f.entry("gun", "assets/theatron/textures/item/gun/charged_layer1.png"));
        assertArrayEquals("png:base-body".getBytes(StandardCharsets.UTF_8), f.entry("gun", "assets/theatron/textures/item/gun.png"));
        assertNull(f.entry("gun", "assets/theatron/textures/item/gun_layer1.png"));
    }

    @Test
    void twoBuildsOfTheSameVariantInputProduceTheSameZipBytes() throws Exception {
        Fixture f = new Fixture(temporary);
        List<CompilerInput.SourceAsset> assets = new ArrayList<>();
        assets.add(f.texture("theatron:buckler", "texture", "layer0", null, "base"));
        assets.add(f.model("theatron:buckler", "blocking", null, geometric(1)));
        assets.add(f.texture("theatron:buckler", "blocking_texture", "layer0", "blocking", "blocking"));
        JsonArray variants = new JsonArray();
        JsonObject blocking = new JsonObject();
        blocking.addProperty("state", "blocking");
        blocking.addProperty("model", "blocking");
        variants.add(blocking);
        List<CompilerInput.RuntimeResource> resources = resources(resource("theatron:buckler", "theatron:item/buckler", "minecraft:shield", variants));
        CompilationResult first = f.compile(assets, resources, "first");
        java.util.Collections.reverse(assets);
        CompilationResult second = f.compile(assets, resources, "second");
        assertArrayEquals(Files.readAllBytes(temporary.resolve("first/pack.zip")), Files.readAllBytes(temporary.resolve("second/pack.zip")));
        assertEquals(first.artifactSha256(), second.artifactSha256());
    }

    @Test
    void variantPathsSitUnderTheItemsOwnFolderBesideASiblingItem() throws Exception {
        Fixture f = new Fixture(temporary);
        List<CompilerInput.SourceAsset> assets = new ArrayList<>();
        assets.add(f.texture("theatron:bow", "texture", "layer0", null, "base"));
        assets.add(f.model("theatron:bow", "pulling_0", null, geometric(1)));
        assets.add(f.texture("theatron:bow", "pulling_0_texture", "layer0", "pulling_0", "drawn"));
        assets.add(f.texture("theatron:bow_pulling_0", "texture", "layer0", null, "sibling"));
        JsonArray variants = new JsonArray();
        JsonObject pulling = new JsonObject();
        pulling.addProperty("state", "pulling");
        pulling.addProperty("index", 0);
        pulling.addProperty("model", "pulling_0");
        variants.add(pulling);
        f.compile(assets, resources(
            resource("theatron:bow", "theatron:item/bow", "minecraft:bow", variants),
            resource("theatron:bow_pulling_0", "theatron:item/bow_pulling_0", "minecraft:paper", null)), "paths");
        assertNotNull(f.entry("paths", "assets/theatron/models/item/bow/pulling_0.json"));
        assertNotNull(f.entry("paths", "assets/theatron/textures/item/bow/pulling_0.png"));
        assertNotNull(f.entry("paths", "assets/theatron/models/item/bow_pulling_0.json"));
        assertArrayEquals("png:sibling".getBytes(StandardCharsets.UTF_8), f.entry("paths", "assets/theatron/textures/item/bow_pulling_0.png"));
        assertArrayEquals("png:drawn".getBytes(StandardCharsets.UTF_8), f.entry("paths", "assets/theatron/textures/item/bow/pulling_0.png"));
    }

    @Test
    void refusesAVariantOnTheWrongCarrierWithoutItsModelOrBeyondTheLimit() throws Exception {
        Fixture f = new Fixture(temporary);
        List<CompilerInput.SourceAsset> assets = new ArrayList<>();
        assets.add(f.texture("theatron:blade", "texture", "layer0", null, "base"));
        assets.add(f.model("theatron:blade", "pulling_0", null, geometric(1)));
        assets.add(f.texture("theatron:blade", "pulling_0_texture", "layer0", "pulling_0", "drawn"));
        JsonArray variants = new JsonArray();
        JsonObject pulling = new JsonObject();
        pulling.addProperty("state", "pulling");
        pulling.addProperty("index", 0);
        pulling.addProperty("model", "pulling_0");
        variants.add(pulling);
        var sword = resources(resource("theatron:blade", "theatron:item/blade", "minecraft:diamond_sword", variants));
        assertEquals("variant.carrier", assertThrows(CompilationException.class, () -> f.compile(assets, sword, "sword")).code());
        var unbound = resources(resource("theatron:blade", "theatron:item/blade", "minecraft:bow", variants));
        var withoutModel = assets.stream().filter(asset -> !asset.bindingId().equals("pulling_0")).toList();
        assertEquals("variant.model", assertThrows(CompilationException.class, () -> f.compile(withoutModel, unbound, "unbound")).code());
        JsonArray many = new JsonArray();
        for (int i = 0; i < 17; i++) { JsonObject v = new JsonObject(); v.addProperty("state", "damaged"); v.addProperty("index", i); v.addProperty("model", "d" + i); many.add(v); }
        var seventeen = resources(resource("theatron:blade", "theatron:item/blade", "minecraft:diamond_sword", many));
        assertEquals("variant.limit", assertThrows(CompilationException.class, () -> f.compile(assets, seventeen, "many")).code());
    }

    /**
     * Storage-open models (ADR-0142): a chest selects its open lid on custom_model_data string 0 = the reserved string, the
     * closed base model as fallback, on any carrier.
     */
    @Test
    void theStorageOpenModelSelectsOnTheReservedCustomModelDataString() throws Exception {
        Fixture f = new Fixture(temporary);
        List<CompilerInput.SourceAsset> assets = new ArrayList<>();
        assets.add(f.texture("theatron:chest", "texture", "layer0", null, "closed"));
        assets.add(f.model("theatron:chest", "model", null, geometric(1)));
        assets.add(f.model("theatron:chest", "open", null, geometric(1)));
        assets.add(f.texture("theatron:chest", "open_texture", "layer0", "open", "open"));
        JsonArray variants = new JsonArray();
        variants.add(storageOpen("open"));
        f.compile(assets, resources(resource("theatron:chest", "theatron:item/chest", "minecraft:paper", variants)), "chest");
        assertArrayEquals(Files.readAllBytes(GOLDENS.resolve("furniture-storage-open.json")), f.entry("chest", "assets/theatron/items/item/chest.json"));
        assertNotNull(f.entry("chest", "assets/theatron/models/item/chest/furniture-storage-open.json"));
        assertArrayEquals("png:open".getBytes(StandardCharsets.UTF_8), f.entry("chest", "assets/theatron/textures/item/chest/furniture-storage-open.png"));
        assertArrayEquals("png:closed".getBytes(StandardCharsets.UTF_8), f.entry("chest", "assets/theatron/textures/item/chest.png"));
    }

    @Test
    void refusesAStorageOpenModelTwiceWithAnIndexOrBesideAnotherFamily() throws Exception {
        Fixture f = new Fixture(temporary);
        List<CompilerInput.SourceAsset> assets = new ArrayList<>();
        assets.add(f.texture("theatron:chest", "texture", "layer0", null, "closed"));
        assets.add(f.model("theatron:chest", "open", null, geometric(1)));
        assets.add(f.texture("theatron:chest", "open_texture", "layer0", "open", "open"));
        java.util.function.Function<JsonArray, List<CompilerInput.RuntimeResource>> chest =
            variants -> resources(resource("theatron:chest", "theatron:item/chest", "minecraft:bow", variants));
        JsonArray twice = new JsonArray();
        twice.add(storageOpen("open"));
        twice.add(storageOpen("open"));
        assertEquals("variant.duplicate", assertThrows(CompilationException.class, () -> f.compile(assets, chest.apply(twice), "twice")).code());
        JsonArray indexed = new JsonArray();
        JsonObject withIndex = storageOpen("open");
        withIndex.addProperty("index", 0);
        indexed.add(withIndex);
        assertEquals("variant.index", assertThrows(CompilationException.class, () -> f.compile(assets, chest.apply(indexed), "indexed")).code());
        JsonArray mixed = new JsonArray();
        mixed.add(storageOpen("open"));
        JsonObject pulling = new JsonObject();
        pulling.addProperty("state", "pulling");
        pulling.addProperty("index", 0);
        pulling.addProperty("model", "open");
        mixed.add(pulling);
        assertEquals("variant.family", assertThrows(CompilationException.class, () -> f.compile(assets, chest.apply(mixed), "mixed")).code());
    }

    private static JsonObject storageOpen(String model) {
        JsonObject variant = new JsonObject();
        variant.addProperty("state", ItemVariants.STORAGE_OPEN);
        variant.addProperty("model", model);
        return variant;
    }

    private record Family(String key, String presentation, String material, String[][] variants) {
        static Family of(String name) {
            return switch (name) {
                case "bow" -> new Family("theatron:bow", "theatron:item/bow", "minecraft:bow",
                    new String[][] {{"pulling", "0"}, {"pulling", "1"}, {"pulling", "2"}});
                case "crossbow" -> new Family("theatron:gun", "theatron:item/gun", "minecraft:crossbow",
                    new String[][] {{"pulling", "0"}, {"pulling", "1"}, {"pulling", "2"}, {"charged", null}, {"firework", null}});
                case "crossbow-charged-only" -> new Family("theatron:gun", "theatron:item/gun", "minecraft:crossbow",
                    new String[][] {{"charged", null}});
                case "shield" -> new Family("theatron:buckler", "theatron:item/buckler", "minecraft:shield", new String[][] {{"blocking", null}});
                case "fishing_rod" -> new Family("theatron:rod", "theatron:item/rod", "minecraft:fishing_rod", new String[][] {{"cast", null}});
                case "damaged" -> new Family("theatron:blade", "theatron:item/blade", "minecraft:diamond_sword",
                    new String[][] {{"damaged", "0"}, {"damaged", "1"}, {"damaged", "2"}, {"damaged", "3"}});
                // A bow or a shield is a damageable carrier too: with only damaged states it is the damage tree.
                case "bow-damaged" -> new Family("theatron:bow", "theatron:item/bow", "minecraft:bow",
                    new String[][] {{"damaged", "0"}, {"damaged", "1"}, {"damaged", "2"}});
                case "shield-damaged" -> new Family("theatron:buckler", "theatron:item/buckler", "minecraft:shield",
                    new String[][] {{"damaged", "0"}});
                default -> throw new IllegalArgumentException(name);
            };
        }
    }

    private static JsonObject resource(String key, String presentationKey, String material, JsonArray variants) {
        JsonObject body = new JsonObject();
        body.addProperty("presentationInputHash", PRESENTATION_HASH);
        JsonObject presentation = new JsonObject();
        presentation.addProperty("key", presentationKey);
        presentation.addProperty("name", "Item");
        if (variants != null) presentation.add("variants", variants);
        body.add("presentation", presentation);
        JsonObject carrier = new JsonObject();
        carrier.addProperty("material", material);
        body.add("carrier", carrier);
        JsonObject wrapper = new JsonObject();
        wrapper.addProperty("key", key);
        wrapper.add("body", body);
        return wrapper;
    }

    private static CompilerInput.RuntimeResource resource(JsonObject wrapper) {
        return new CompilerInput.RuntimeResource(wrapper.get("key").getAsString(), "theatron:content.item", 1,
            wrapper.getAsJsonObject("body"), List.of("content"), List.of());
    }

    private static List<CompilerInput.RuntimeResource> resources(JsonObject... wrappers) {
        List<CompilerInput.RuntimeResource> result = new ArrayList<>();
        for (JsonObject wrapper : wrappers) result.add(resource(wrapper));
        return result;
    }

    /** A geometric model whose faces reference `count` source textures, like the gun crossbow family. */
    static byte[] geometric(int count) {
        JsonObject model = new JsonObject();
        JsonObject textures = new JsonObject();
        for (int index = 0; index < count; index++) textures.addProperty("t" + index, "vendor:gun/texture_" + index);
        textures.addProperty("particle", "#t0");
        model.add("textures", textures);
        JsonArray elements = new JsonArray();
        for (int index = 0; index < count; index++) {
            JsonObject element = new JsonObject();
            JsonArray from = new JsonArray(); from.add(index); from.add(0); from.add(0);
            JsonArray to = new JsonArray(); to.add(index + 1); to.add(1); to.add(1);
            element.add("from", from); element.add("to", to);
            JsonObject faces = new JsonObject();
            JsonObject face = new JsonObject(); face.addProperty("texture", "#t" + index);
            faces.add("north", face);
            element.add("faces", faces);
            elements.add(element);
        }
        model.add("elements", elements);
        return model.toString().getBytes(StandardCharsets.UTF_8);
    }

    static final class Fixture {
        final Path root;
        final Path sources;
        Fixture(Path root) throws Exception {
            this.root = root;
            this.sources = Files.createDirectories(root.resolve("sources"));
        }
        CompilerInput.SourceAsset texture(String owner, String bindingId, String slot, String forModel, String seed) throws Exception {
            byte[] bytes = ("png:" + seed).getBytes(StandardCharsets.UTF_8);
            String hash = hash(bytes);
            Files.write(sources.resolve(hash), bytes);
            return new CompilerInput.SourceAsset(owner, bindingId, "texture", hash, bytes.length, "image/png", "private/" + bindingId, null, slot, forModel);
        }
        CompilerInput.SourceAsset model(String owner, String bindingId, String forModel, byte[] bytes) throws Exception {
            String hash = hash(bytes);
            Files.write(sources.resolve(hash), bytes);
            return new CompilerInput.SourceAsset(owner, bindingId, "model", hash, bytes.length, "application/json", "private/" + bindingId, null, null, forModel);
        }
        CompilationResult compile(List<CompilerInput.SourceAsset> assets, List<CompilerInput.RuntimeResource> resources, String name) throws Exception {
            Path output = Files.createDirectories(root.resolve(name));
            return new ResourcePackCompiler().compile(new CompilerInput(1, "paper-1.21.4", "resource-pack-compiler-v7",
                PRESENTATION_HASH, MODULE_PLAN_HASH, "optional", resources, List.of(), assets, List.of()), sources, output);
        }
        byte[] entry(String name, String path) throws Exception {
            try (ZipFile zip = new ZipFile(root.resolve(name).resolve("pack.zip").toFile())) {
                var entry = zip.getEntry(path);
                return entry == null ? null : zip.getInputStream(entry).readAllBytes();
            }
        }
        JsonObject json(String name, String path) throws Exception {
            byte[] bytes = entry(name, path);
            assertNotNull(bytes, path);
            return JsonParser.parseString(new String(bytes, StandardCharsets.UTF_8)).getAsJsonObject();
        }
    }

    static String hash(byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }
}
