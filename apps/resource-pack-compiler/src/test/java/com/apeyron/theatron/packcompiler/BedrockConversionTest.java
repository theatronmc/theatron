package com.apeyron.theatron.packcompiler;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.apeyron.theatron.packcompiler.BedrockOutput.SkipReason;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.stream.Stream;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * The uploaded Java pack as the lowest layer of the Bedrock Pack (Sprint 200.2), driven through the compile seam with a
 * pack zip in and a small synthetic vanilla pack standing in for the worker's.
 */
final class BedrockConversionTest {
    private static final String PRESENTATION_HASH = "a".repeat(64);
    private static final String MODULE_PLAN_HASH = "b".repeat(64);
    private static final int RED = 0xffff0000, GREEN = 0xff00ff00, BLUE = 0xff0000ff, WHITE = 0xffffffff;
    private static final String WAND_ICON = "textures/theatron/" + BedrockItem.name("theatron:item/wand") + ".png";

    @TempDir Path temporary;
    private Path sources;
    private Path vanillaPacks;
    private Map<String, byte[]> vanilla;

    @BeforeEach
    void installVanillaPack() throws Exception {
        sources = Files.createDirectories(temporary.resolve("sources"));
        vanillaPacks = Files.createDirectories(temporary.resolve("vanilla"));
        vanilla = new LinkedHashMap<>();
        vanilla.put("pack.mcmeta", "{\"pack\":{\"pack_format\":46,\"description\":\"Minecraft 1.21.4\"}}".getBytes(StandardCharsets.UTF_8));
        vanilla.put("assets/minecraft/textures/font/accented.png", png(144, 144, GREEN));
        vanilla.put("assets/minecraft/textures/font/ascii.png", png(128, 128, WHITE));
        vanilla.put("assets/minecraft/textures/font/nonlatin_european.png", png(128, 128, BLUE));
        vanilla.put("assets/minecraft/textures/entity/sheep/sheep.png", png(64, 32, WHITE));
        Files.write(VanillaPacks.path(vanillaPacks, "1.21.4"), zip(vanilla));
    }

    @Test
    void retexturesSoundsGlyphsAndAnimatedBlocksReachBedrockBelowTheItems() throws Exception {
        Build build = compile("full", fullPack(), BedrockConversion.Limits.DEFAULT);
        assertEquals(new BedrockOutput.Conversion(new BedrockOutput.Converted(4, 2, 1, 1),
            List.of(new BedrockOutput.Skipped("assets/minecraft/textures/item/diamond.png.mcmeta", SkipReason.ANIMATED_ITEM_TEXTURE)),
            1, null), build.result.bedrock().conversion());
        Map<String, byte[]> entries = build.bedrockEntries();
        assertArrayEquals(png(16, 16, RED), entries.get("textures/blocks/stone.png"));
        // Only the lane's overlay applies: dirt from it, stone not from the newer lane's.
        assertArrayEquals(png(16, 16, GREEN), entries.get("textures/blocks/dirt.png"));
        BufferedImage diamond = ImageIO.read(new ByteArrayInputStream(entries.get("textures/items/diamond.png")));
        assertEquals(List.of(16, 16, BLUE), List.of(diamond.getWidth(), diamond.getHeight(), diamond.getRGB(0, 0)));
        assertEquals(JsonParser.parseString("""
            [{"atlas_tile":"sea_lantern","blend_frames":true,"flipbook_texture":"textures/blocks/sea_lantern",
              "frames":[0,1,1,2,3],"ticks_per_frame":2}]"""), json(entries, BedrockConversion.FLIPBOOKS));
        JsonObject sounds = json(entries, "sounds/sound_definitions.json").getAsJsonObject().getAsJsonObject("sound_definitions");
        // Under the names Geyser sends: `minecraft:` dropped, a custom namespace kept.
        assertEquals(Set.of("custom.boom", "theatron:item.bell"), sounds.keySet());
        assertEquals("sounds/custom/boom", soundName(sounds, "custom.boom"));
        assertEquals("sounds/theatron/bell", soundName(sounds, "theatron:item.bell"));
        assertArrayEquals(ogg("boom"), entries.get("sounds/custom/boom.ogg"));
        assertArrayEquals(ogg("bell"), entries.get("sounds/theatron/bell.ogg"));
        assertNotNull(entries.get("font/glyph_E0.png"));
        assertTrue(entries.containsKey(WAND_ICON));
        assertEquals(BedrockOutput.MAPPED, build.result.bedrock().items().get(0).outcome());
        assertEquals(1, JsonParser.parseString(new String(entries.get("manifest.json"), StandardCharsets.UTF_8))
            .getAsJsonObject().getAsJsonObject("header").getAsJsonArray("version").get(0).getAsInt());
    }

    @Test
    void whatBedrockCannotTakeIsSkippedAndNamedWithItsReason() throws Exception {
        Map<String, byte[]> pack = pack();
        pack.put("README.txt", text("hello"));
        pack.put("assets/minecraft/shaders/core/rendertype_text.vsh", text("void main() {}"));
        pack.put("assets/minecraft/post_effect/creeper.json", text("{}"));
        pack.put("assets/minecraft/textures/gui/container/generic_54.png", png(256, 256, RED));
        pack.put("assets/minecraft/textures/gui/sprites/container/enchanting_table/enchantment_slot.png", png(108, 19, RED));
        pack.put("assets/minecraft/font/uniform.json", text("{\"providers\":[]}"));
        pack.put("assets/minecraft/font/fancy.ttf", text("ttf"));
        pack.put("assets/minecraft/models/item/diamond_sword.json", text("{\"parent\":\"item/handheld\"}"));
        pack.put("assets/minecraft/items/diamond_sword.json", text("{\"model\":{}}"));
        pack.put("assets/minecraft/models/block/stone.json", text("{}"));
        pack.put("assets/minecraft/blockstates/stone.json", text("{}"));
        pack.put("assets/minecraft/lang/en_us.json", text("{}"));
        pack.put("assets/minecraft/textures/item/diamond_sword.png", png(16, 16, BLUE));
        pack.put("assets/vendor/textures/item/wand.png", png(16, 16, BLUE));
        pack.put("assets/minecraft/textures/block/pietra_é.png", png(16, 16, BLUE));
        pack.put("assets/minecraft/textures/block/Stone.png", png(16, 16, BLUE));
        pack.put("assets/minecraft/textures/block/dirt.png", png(16, 16, GREEN));
        pack.put("assets/minecraft/textures/block/dirt.png.mcmeta", text("{\"animation\":{},\"sodium\":{}}"));
        pack.put("assets/minecraft/textures/block/gravel.png", text("not a png"));
        pack.put("assets/minecraft/textures/block/sand.png", pngHeader(8192, 8192));
        pack.put("assets/theatron/sounds.json", text("{\"item.bell\":"));
        // Valid JSON that creative still refuses: left out once it gives up on it, and the pack read again.
        pack.put("assets/vendor/sounds.json", text("{\"item.horn\":{\"sounds\":[{\"name\":\"vendor:Horn Blast\"}]}}"));
        pack.put("__MACOSX/._stone.png", text("junk"));
        Build build = compile("skipped", pack, BedrockConversion.Limits.DEFAULT);
        BedrockOutput.Conversion conversion = build.result.bedrock().conversion();
        assertEquals(List.of(
            skipped("README.txt", SkipReason.OTHER),
            skipped("assets/minecraft/blockstates/stone.json", SkipReason.OTHER),
            skipped("assets/minecraft/font/fancy.ttf", SkipReason.NON_DEFAULT_FONT),
            skipped("assets/minecraft/font/uniform.json", SkipReason.NON_DEFAULT_FONT),
            skipped("assets/minecraft/items/diamond_sword.json", SkipReason.TEXTURE_ONLY_MODEL),
            skipped("assets/minecraft/lang/en_us.json", SkipReason.OTHER),
            skipped("assets/minecraft/models/block/stone.json", SkipReason.OTHER),
            skipped("assets/minecraft/models/item/diamond_sword.json", SkipReason.TEXTURE_ONLY_MODEL),
            skipped("assets/minecraft/post_effect/creeper.json", SkipReason.SHADER),
            skipped("assets/minecraft/shaders/core/rendertype_text.vsh", SkipReason.SHADER),
            skipped("assets/minecraft/textures/block/Stone.png", SkipReason.UNREADABLE),
            skipped("assets/minecraft/textures/block/dirt.png.mcmeta", SkipReason.UNREADABLE),
            skipped("assets/minecraft/textures/block/gravel.png", SkipReason.UNREADABLE),
            skipped("assets/minecraft/textures/block/pietra_é.png", SkipReason.UNREADABLE),
            skipped("assets/minecraft/textures/block/sand.png", SkipReason.OTHER),
            skipped("assets/minecraft/textures/gui/container/generic_54.png", SkipReason.CUSTOM_GUI),
            skipped("assets/theatron/sounds.json", SkipReason.UNREADABLE),
            skipped("assets/vendor/sounds.json", SkipReason.UNREADABLE),
            skipped("assets/vendor/textures/item/wand.png", SkipReason.OTHER)), conversion.skipped());
        assertEquals(19, conversion.skippedCount());
        assertEquals(new BedrockOutput.Converted(3, 0, 0, 0), conversion.converted());
        assertEquals(null, conversion.failure());
        Map<String, byte[]> entries = build.bedrockEntries();
        assertTrue(entries.containsKey("textures/blocks/dirt.png"));
        assertTrue(entries.containsKey("textures/items/diamond_sword.png"));
        assertTrue(entries.containsKey("textures/ui/enchanting_active_background.png"));
        assertTrue(entries.keySet().stream().noneMatch(path -> path.contains("generic_54") || path.contains("wand.png")));
    }

    @Test
    void theSkippedListIsCappedAndTheCountIsNot() throws Exception {
        Map<String, byte[]> pack = pack();
        for (int index = 0; index < BedrockOutput.SKIPPED_LIST_LIMIT + 20; index++) {
            pack.put("assets/minecraft/lang/l" + String.format("%04d", index) + ".json", text("{}"));
        }
        BedrockOutput.Conversion conversion = compile("many", pack, BedrockConversion.Limits.DEFAULT).result.bedrock().conversion();
        assertEquals(BedrockOutput.SKIPPED_LIST_LIMIT, conversion.skipped().size());
        assertEquals(BedrockOutput.SKIPPED_LIST_LIMIT + 20, conversion.skippedCount());
        assertEquals("assets/minecraft/lang/l0000.json", conversion.skipped().get(0).path());
    }

    @Test
    void theItemsFilesWinOverTheUploadedPackOnAClash() throws Exception {
        Map<String, byte[]> pack = pack();
        pack.put("assets/minecraft/" + WAND_ICON, png(16, 16, GREEN));
        pack.put("assets/minecraft/textures/block/stone.png", png(16, 16, BLUE));
        Build build = compile("clash", pack, BedrockConversion.Limits.DEFAULT);
        assertArrayEquals(png(16, 16, RED), build.bedrockEntries().get(WAND_ICON));
        assertArrayEquals(png(16, 16, BLUE), build.bedrockEntries().get("textures/blocks/stone.png"));
        assertEquals(new BedrockOutput.Converted(1, 0, 0, 0), build.result.bedrock().conversion().converted());
    }

    @Test
    void aFailedConversionLeavesTheItemsInTheBedrockPackAndJavaUntouched() throws Exception {
        Map<String, byte[]> pack = fullPack();
        pack.put("assets/minecraft/textures/block/noise.png", noise(1024));
        Build java = compile("java", pack, false, BedrockConversion.Limits.DEFAULT);
        Files.delete(VanillaPacks.path(vanillaPacks, "1.21.4"));
        assertFailedConversion(java, compile("missing", pack, BedrockConversion.Limits.DEFAULT),
            "The vanilla pack for 1.21.4 is not installed on the build worker.");
        installVanillaPack();
        assertFailedConversion(java, compile("large", pack, new BedrockConversion.Limits(BedrockConversion.BUDGET, 1024 * 1024)),
            "The converted pack is larger than 1 MiB.");
    }

    /**
     * How far a conversion gets by its budget depends on the worker's load, so a cut one fails the whole Bedrock half
     * rather than publish a pack without its layer: here a conversion of about a second against a 100 ms budget.
     */
    @Test
    void aConversionPastItsBudgetFailsTheWholeBedrockHalf() throws Exception {
        Map<String, byte[]> pack = fullPack();
        byte[] noise = noise(1024);
        for (int index = 0; index < 4; index++) pack.put("assets/minecraft/textures/block/noise_" + index + ".png", noise);
        Build java = compile("java", pack, false, BedrockConversion.Limits.DEFAULT);
        Build late = compile("late", pack, new BedrockConversion.Limits(Duration.ofMillis(100), BedrockConversion.MAX_OUTPUT_BYTES));
        String failure = "The Bedrock Pack could not be built: " + BedrockConversion.TOOK_TOO_LONG;
        assertEquals(BedrockOutput.failed(failure, BedrockOutput.Conversion.failed(failure)), late.result.bedrock());
        try (Stream<Path> files = Files.list(late.output)) {
            assertEquals(List.of(late.output.resolve("pack.zip")), files.toList());
        }
        assertArrayEquals(Files.readAllBytes(java.output.resolve("pack.zip")), Files.readAllBytes(late.output.resolve("pack.zip")));
        assertEquals(java.result.entries(), late.result.entries());
    }

    @Test
    void pastEightFilesTheParserGivesUpOnTheConversionFails() throws Exception {
        Map<String, byte[]> pack = pack();
        pack.put("assets/minecraft/textures/block/stone.png", png(16, 16, RED));
        for (int index = 0; index <= BedrockConversion.MAX_UNREADABLE_FILES; index++) {
            pack.put("assets/vendor" + index + "/sounds.json", text("{\"horn\":{\"sounds\":[{\"name\":\"vendor:Horn Blast\"}]}}"));
        }
        Build build = compile("unreadable", pack, BedrockConversion.Limits.DEFAULT);
        assertEquals(BedrockOutput.Conversion.failed("More than 8 files of the pack could not be read."), build.result.bedrock().conversion());
        assertTrue(build.bedrockEntries().containsKey(WAND_ICON));
    }

    @Test
    void noConvertedFileIsAVanillaFileOrWhatAPackOfNothingConvertsTo() throws Exception {
        Map<String, byte[]> pack = fullPack();
        pack.put("assets/minecraft/textures/font/ascii.png", png(128, 128, RED));
        pack.put("assets/minecraft/textures/entity/sheep/sheep_wool.png", png(64, 32, GREEN));
        Build nothing = compile("nothing", pack(), BedrockConversion.Limits.DEFAULT);
        assertEquals(new BedrockOutput.Converted(0, 0, 0, 0), nothing.result.bedrock().conversion().converted());
        Build withoutUpload = compile("items", null, BedrockConversion.Limits.DEFAULT);
        assertEquals(withoutUpload.bedrockEntries().keySet(), nothing.bedrockEntries().keySet());
        Build build = compile("derived", pack, BedrockConversion.Limits.DEFAULT);
        assertTrue(build.bedrockEntries().containsKey("font/default8.png"));
        for (var entry : build.bedrockEntries().entrySet()) {
            for (var file : vanilla.entrySet()) {
                assertFalse(Arrays.equals(file.getValue(), entry.getValue()), entry.getKey() + " is vanilla " + file.getKey());
            }
        }
    }

    @Test
    void theSameUploadGivesTheSameBedrockBytesWhateverItsFileOrder() throws Exception {
        Map<String, byte[]> pack = fullPack();
        Build first = compile("first", pack, BedrockConversion.Limits.DEFAULT);
        List<String> reversed = new ArrayList<>(pack.keySet());
        Collections.reverse(reversed);
        Map<String, byte[]> reordered = new LinkedHashMap<>();
        reversed.forEach(path -> reordered.put(path, pack.get(path)));
        Build second = compile("second", reordered, BedrockConversion.Limits.DEFAULT);
        assertArrayEquals(Files.readAllBytes(first.output.resolve(BedrockPack.PACK_FILE)), Files.readAllBytes(second.output.resolve(BedrockPack.PACK_FILE)));
        assertEquals(first.result.bedrock(), second.result.bedrock());
    }

    /** `conversion` is in the result exactly when the build has Bedrock Support on and an uploaded pack. */
    @Test
    void theReportIsPresentOnlyWithBedrockSupportAndAnUploadedPack() throws Exception {
        Build java = compile("java-only", fullPack(), false, BedrockConversion.Limits.DEFAULT);
        assertFalse(resultJson(java).has("bedrock"));
        assertFalse(resultJson(compile("no-upload", null, BedrockConversion.Limits.DEFAULT)).getAsJsonObject("bedrock").has("conversion"));
        Build both = compile("both", fullPack(), BedrockConversion.Limits.DEFAULT);
        JsonObject conversion = resultJson(both).getAsJsonObject("bedrock").getAsJsonObject("conversion");
        assertEquals(Set.of("converted", "skipped", "skippedCount", "failure"), conversion.keySet());
        assertTrue(conversion.get("failure").isJsonNull());
        assertArrayEquals(Files.readAllBytes(java.output.resolve("pack.zip")), Files.readAllBytes(both.output.resolve("pack.zip")));
    }

    /**
     * PackConverter draws a particle sheet a particle's side squared a side and a glyph page sixteen of its largest glyph a
     * side: at 512 and 1024 px they would exhaust any heap, and a 1024 px flipbook of sixteen frames is 64 MB decoded. The
     * textures reach it subsampled, and the compile, run as the worker runs it, stays within 256 MB.
     */
    @Test
    void texturesPackConverterWouldMultiplyAreHeldSmallEnoughForASmallHeap() throws Exception {
        Map<String, byte[]> pack = pack();
        pack.put("assets/minecraft/textures/particle/generic_0.png", png(512, 512, RED));
        pack.put("assets/minecraft/font/default.json", text("{\"providers\":[{\"type\":\"bitmap\",\"file\":\"minecraft:font/menu.png\",\"ascent\":8,\"chars\":[\"\\ue000\"]}]}"));
        pack.put("assets/minecraft/textures/font/menu.png", png(1024, 1024, GREEN));
        pack.put("assets/minecraft/textures/block/sea_lantern.png", png(1024, 16 * 1024, BLUE));
        pack.put("assets/minecraft/textures/block/sea_lantern.png.mcmeta", text("{\"animation\":{}}"));
        Path input = temporary.resolve("large-input.json");
        Files.writeString(input, new Gson().toJson(input(pack, true)));
        Path output = Files.createDirectories(temporary.resolve("large"));
        ProcessBuilder compiler = new ProcessBuilder(ProcessHandle.current().info().command().orElseThrow(), "-Xmx256m",
            "-XX:+ExitOnOutOfMemoryError", "-cp", System.getProperty("java.class.path"), CompilerMain.class.getName(),
            input.toString(), sources.toString(), output.toString()).redirectErrorStream(true);
        compiler.environment().put(VanillaPacks.DIRECTORY_VARIABLE, vanillaPacks.toString());
        Process process = compiler.start();
        String log = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        assertEquals(0, process.waitFor(), log);
        JsonObject conversion = JsonParser.parseString(Files.readString(output.resolve("result.json"))).getAsJsonObject()
            .getAsJsonObject("bedrock").getAsJsonObject("conversion");
        assertTrue(conversion.get("failure").isJsonNull(), conversion.toString());
        Map<String, byte[]> entries = new Build(output, null).bedrockEntries();
        BufferedImage page = ImageIO.read(new ByteArrayInputStream(entries.get("font/glyph_E0.png")));
        assertEquals(16 * UploadedPackSanitizer.MAX_GLYPH_SIDE, page.getWidth());
        assertTrue(entries.containsKey("textures/particle/particles.png"), entries.keySet().toString());
        BufferedImage lantern = ImageIO.read(new ByteArrayInputStream(entries.get("textures/blocks/sea_lantern.png")));
        assertEquals(List.of(256, 4096), List.of(lantern.getWidth(), lantern.getHeight()));
        assertEquals("textures/blocks/sea_lantern", json(entries, BedrockConversion.FLIPBOOKS).getAsJsonArray().get(0)
            .getAsJsonObject().get("flipbook_texture").getAsString());
    }

    @Test
    void everyLaneNamesTheMinecraftVersionOfPluginTargets() throws Exception {
        Map<String, String> specs = new TreeMap<>();
        for (TargetSpec target : TargetSpec.values()) specs.put(target.id(), target.minecraftVersion());
        assertEquals(lanes(), specs);
    }

    /** Mojang republishing a lane's client jar fails the vanilla pack's preparation instead of changing the Bedrock output. */
    @Test
    void everyLaneMinecraftVersionHasAPinnedClientJar() throws Exception {
        Map<String, VanillaPacks.Pin> pins = VanillaPacks.pins();
        assertEquals(new TreeSet<>(lanes().values()), pins.keySet());
        pins.forEach((version, pin) -> assertTrue(pin.sha1().matches("[0-9a-f]{40}") && pin.size() > 0, version));
    }

    /** Each plugin lane's Minecraft version, by lane. */
    private static Map<String, String> lanes() throws Exception {
        Map<String, String> lanes = new TreeMap<>();
        for (JsonElement target : JsonParser.parseString(Files.readString(Path.of("../plugin/targets.json"))).getAsJsonObject().getAsJsonArray("targets")) {
            lanes.put(target.getAsJsonObject().get("name").getAsString(), target.getAsJsonObject().get("minecraftVersion").getAsString());
        }
        return lanes;
    }

    private void assertFailedConversion(Build java, Build failed, String failure) throws Exception {
        assertEquals(BedrockOutput.Conversion.failed(failure), failed.result.bedrock().conversion());
        assertEquals(List.of(new BedrockOutput.Item("theatron:wand", BedrockOutput.MAPPED, List.of())), failed.result.bedrock().items());
        Map<String, byte[]> entries = failed.bedrockEntries();
        assertTrue(entries.containsKey(WAND_ICON));
        assertTrue(entries.keySet().stream().noneMatch(path -> path.startsWith("sounds/") || path.startsWith("textures/blocks/")));
        assertArrayEquals(Files.readAllBytes(java.output.resolve("pack.zip")), Files.readAllBytes(failed.output.resolve("pack.zip")));
        assertEquals(java.result.entries(), failed.result.entries());
    }

    /** A retexture, an overlay per lane, an animated block and item, sounds in two namespaces and a default-font page. */
    private static Map<String, byte[]> fullPack() throws Exception {
        Map<String, byte[]> pack = new TreeMap<>();
        pack.put("pack.mcmeta", text("""
            {"pack":{"pack_format":46,"description":"Server"},
             "overlays":{"entries":[{"formats":[46,46],"directory":"lane"},{"formats":[70,99],"directory":"newer"}]}}"""));
        pack.put("assets/minecraft/textures/block/stone.png", png(16, 16, RED));
        pack.put("lane/assets/minecraft/textures/block/dirt.png", png(16, 16, GREEN));
        pack.put("newer/assets/minecraft/textures/block/stone.png", png(16, 16, BLUE));
        pack.put("assets/minecraft/textures/block/sea_lantern.png", strip(16, 4, RED, GREEN, BLUE, WHITE));
        pack.put("assets/minecraft/textures/block/sea_lantern.png.mcmeta",
            text("{\"animation\":{\"frametime\":2,\"interpolate\":true,\"frames\":[0,{\"index\":1,\"time\":4},2,3]}}"));
        pack.put("assets/minecraft/textures/item/diamond.png", strip(16, 2, BLUE, RED));
        pack.put("assets/minecraft/textures/item/diamond.png.mcmeta", text("{\"animation\":{\"frametime\":4}}"));
        pack.put("assets/minecraft/sounds.json", text("{\"custom.boom\":{\"sounds\":[\"custom/boom\"]}}"));
        pack.put("assets/minecraft/sounds/custom/boom.ogg", ogg("boom"));
        pack.put("assets/theatron/sounds.json", text("{\"item.bell\":{\"sounds\":[\"theatron:bell\"]}}"));
        pack.put("assets/theatron/sounds/bell.ogg", ogg("bell"));
        pack.put("assets/minecraft/font/default.json", text("""
            {"providers":[{"type":"reference","id":"minecraft:include/space"},
             {"type":"bitmap","file":"theatron:font/icons.png","ascent":8,"chars":["\\ue000\\ue001"]},
             {"type":"ttf","file":"minecraft:fancy.ttf","shift":[0,0],"size":11,"oversample":2}]}"""));
        pack.put("assets/theatron/textures/font/icons.png", png(32, 16, RED));
        return pack;
    }

    private static Map<String, byte[]> pack() {
        Map<String, byte[]> pack = new TreeMap<>();
        pack.put("pack.mcmeta", text("{\"pack\":{\"pack_format\":46,\"description\":\"Server\"}}"));
        return pack;
    }

    private record Build(Path output, CompilationResult result) {
        Map<String, byte[]> bedrockEntries() throws Exception {
            Map<String, byte[]> entries = new TreeMap<>();
            try (ZipFile zip = new ZipFile(output.resolve(BedrockPack.PACK_FILE).toFile())) {
                for (var entry : Collections.list(zip.entries())) entries.put(entry.getName(), zip.getInputStream(entry).readAllBytes());
            }
            return entries;
        }
    }

    private Build compile(String name, Map<String, byte[]> uploaded, BedrockConversion.Limits limits) throws Exception {
        return compile(name, uploaded, true, limits);
    }

    private Build compile(String name, Map<String, byte[]> uploaded, boolean bedrock, BedrockConversion.Limits limits) throws Exception {
        Path output = Files.createDirectories(temporary.resolve(name));
        return new Build(output, new ResourcePackCompiler(vanillaPacks, limits).compile(input(uploaded, bedrock), sources, output));
    }

    /** One Custom Item, `theatron:wand`, over the uploaded pack when there is one. */
    private CompilerInput input(Map<String, byte[]> uploaded, boolean bedrock) throws Exception {
        List<CompilerInput.SourceAsset> assets = new ArrayList<>();
        byte[] wand = png(16, 16, RED);
        assets.add(new CompilerInput.SourceAsset("theatron:wand", "texture", "texture", source(wand), wand.length, "image/png", "private/wand", null, "layer0"));
        if (uploaded != null) {
            byte[] zip = zip(uploaded);
            assets.add(new CompilerInput.SourceAsset("theatron:server-resource-pack/base", "base-pack", "base-pack", source(zip), zip.length,
                "application/zip", "private/base.zip", null, null));
        }
        JsonObject body = new JsonObject();
        body.addProperty("presentationInputHash", PRESENTATION_HASH);
        JsonObject presentation = new JsonObject();
        presentation.addProperty("key", "theatron:item/wand");
        body.add("presentation", presentation);
        JsonObject carrier = new JsonObject();
        carrier.addProperty("material", "minecraft:paper");
        body.add("carrier", carrier);
        return new CompilerInput(1, "paper-1.21.4", "resource-pack-compiler-v8", PRESENTATION_HASH, MODULE_PLAN_HASH, "optional",
            List.of(new CompilerInput.RuntimeResource("theatron:wand", "theatron:content.item", 1, body, List.of("content"), List.of())),
            List.of(), assets, List.of(), bedrock);
    }

    private static JsonObject resultJson(Build build) {
        return JsonParser.parseString(Json.write(build.result)).getAsJsonObject();
    }

    private String source(byte[] bytes) throws Exception {
        String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        Files.write(sources.resolve(hash), bytes);
        return hash;
    }

    private static BedrockOutput.Skipped skipped(String path, SkipReason reason) {
        return new BedrockOutput.Skipped(path, reason);
    }

    private static JsonElement json(Map<String, byte[]> entries, String path) {
        assertNotNull(entries.get(path), path);
        return JsonParser.parseString(new String(entries.get(path), StandardCharsets.UTF_8));
    }

    private static String soundName(JsonObject definitions, String event) {
        JsonArray sounds = definitions.getAsJsonObject(event).getAsJsonArray("sounds");
        assertEquals(1, sounds.size());
        return sounds.get(0).getAsJsonObject().get("name").getAsString();
    }

    private static byte[] zip(Map<String, byte[]> entries) throws Exception {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(bytes)) {
            for (var entry : entries.entrySet()) {
                zip.putNextEntry(new ZipEntry(entry.getKey()));
                zip.write(entry.getValue());
                zip.closeEntry();
            }
        }
        return bytes.toByteArray();
    }

    private static byte[] text(String value) {
        return value.getBytes(StandardCharsets.UTF_8);
    }

    private static byte[] ogg(String name) {
        return text("OggS " + name);
    }

    private static byte[] png(int width, int height, int argb) throws Exception {
        int[] pixels = new int[width * height];
        Arrays.fill(pixels, argb);
        return Png.encode(width, height, pixels);
    }

    /** Square frames of `side`, one colour each, stacked top to bottom. */
    private static byte[] strip(int side, int frames, int... colours) throws Exception {
        int[] pixels = new int[side * side * frames];
        for (int frame = 0; frame < frames; frame++) Arrays.fill(pixels, frame * side * side, (frame + 1) * side * side, colours[frame]);
        return Png.encode(side, side * frames, pixels);
    }

    /** Incompressible: its conversion is about as large as its pixels. */
    private static byte[] noise(int side) throws Exception {
        Random random = new Random(7);
        int[] pixels = Stream.generate(() -> 0xff000000 | random.nextInt(0x1000000)).limit((long) side * side).mapToInt(Integer::intValue).toArray();
        return Png.encode(side, side, pixels);
    }

    /** A PNG that declares its size and holds no pixels: large by its header only. */
    private static byte[] pngHeader(int width, int height) throws Exception {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        bytes.write(new byte[] {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'});
        byte[] header = ByteBuffer.allocate(13).putInt(width).putInt(height).put((byte) 8).put((byte) 6).put((byte) 0).put((byte) 0).put((byte) 0).array();
        chunk(bytes, "IHDR", header);
        chunk(bytes, "IEND", new byte[0]);
        return bytes.toByteArray();
    }

    private static void chunk(ByteArrayOutputStream bytes, String type, byte[] data) throws Exception {
        CRC32 crc = new CRC32();
        crc.update(type.getBytes(StandardCharsets.US_ASCII));
        crc.update(data);
        bytes.write(ByteBuffer.allocate(4).putInt(data.length).array());
        bytes.write(type.getBytes(StandardCharsets.US_ASCII));
        bytes.write(data);
        bytes.write(ByteBuffer.allocate(4).putInt((int) crc.getValue()).array());
    }
}
