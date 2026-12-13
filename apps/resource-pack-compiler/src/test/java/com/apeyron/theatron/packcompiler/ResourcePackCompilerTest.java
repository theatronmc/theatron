package com.apeyron.theatron.packcompiler;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertNotNull;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.ByteArrayOutputStream;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

final class ResourcePackCompilerTest {
    private static final String PRESENTATION_HASH = "a".repeat(64);
    private static final String MODULE_PLAN_HASH = "b".repeat(64);

    @TempDir Path temporary;

    @Test
    void packBytesDoNotDependOnHostTimeZone() throws Exception {
        Path sources = Files.createDirectory(temporary.resolve("timezone-sources"));
        java.util.TimeZone previous = java.util.TimeZone.getDefault();
        try {
            byte[] expected = null;
            for (String zone : List.of("UTC", "Europe/Rome", "America/Los_Angeles", "Pacific/Kiritimati")) {
                java.util.TimeZone.setDefault(java.util.TimeZone.getTimeZone(zone));
                Path output = Files.createTempDirectory(temporary, "timezone-");
                new ResourcePackCompiler().compile(input("paper-1.21.4", List.of(), List.of()), sources, output);
                byte[] bytes = Files.readAllBytes(output.resolve("pack.zip"));
                if (expected == null) expected = bytes;
                else assertArrayEquals(expected, bytes, zone);
            }
        } finally {
            java.util.TimeZone.setDefault(previous);
        }
    }

    @Test
    void repeatedCleanCompilationsAreByteIdentical() throws Exception {
        Path sources = Files.createDirectory(temporary.resolve("sources"));
        Path first = Files.createDirectory(temporary.resolve("first"));
        Path second = Files.createDirectory(temporary.resolve("second"));
        ResourcePackCompiler compiler = new ResourcePackCompiler();

        CompilationResult firstResult = compiler.compile(input("paper-1.21.4", List.of(), List.of()), sources, first);
        CompilationResult secondResult = compiler.compile(input("paper-1.21.4", List.of(), List.of()), sources, second);

        assertArrayEquals(Files.readAllBytes(first.resolve("pack.zip")), Files.readAllBytes(second.resolve("pack.zip")));
        assertEquals(firstResult.artifactSha256(), secondResult.artifactSha256());
        assertEquals(46, firstResult.packFormat());
        assertEquals(769, firstResult.protocolMin());
        try (ZipFile zip = new ZipFile(first.resolve("pack.zip").toFile())) {
            assertTrue(zip.getEntry("pack.mcmeta") != null);
            assertTrue(zip.getEntry("assets/theatron/items/item/wand.json") != null);
            assertTrue(zip.getEntry("assets/theatron/models/item/wand.json") != null);
        }
    }

    @Test
    void exactTargetOwnsPackAndProtocolMetadata() throws Exception {
        Path sources = Files.createDirectory(temporary.resolve("sources"));
        Path output = Files.createDirectory(temporary.resolve("output"));
        CompilationResult result = new ResourcePackCompiler().compile(
            input("paper-26.2", List.of(), List.of()),
            sources,
            output);
        assertEquals(88, result.packFormat());
        assertEquals(776, result.protocolMin());
        assertEquals(776, result.protocolMax());
        try (ZipFile zip = new ZipFile(output.resolve("pack.zip").toFile())) {
            JsonObject pack = JsonParser.parseReader(new InputStreamReader(
                zip.getInputStream(zip.getEntry("pack.mcmeta")), StandardCharsets.UTF_8))
                .getAsJsonObject().getAsJsonObject("pack");
            assertEquals(88, pack.get("pack_format").getAsInt());
            assertEquals(List.of(88, 0), List.of(
                pack.getAsJsonArray("min_format").get(0).getAsInt(),
                pack.getAsJsonArray("min_format").get(1).getAsInt()));
            assertEquals(pack.get("min_format"), pack.get("max_format"));
        }
    }

    @Test
    void compilesDeterministicMultiTextureLayers() throws Exception {
        Path sources = Files.createDirectory(temporary.resolve("layer-sources"));
        byte[] baseBytes = "base-png".getBytes(StandardCharsets.UTF_8);
        byte[] overlayBytes = "overlay-png".getBytes(StandardCharsets.UTF_8);
        String baseHash = hash(baseBytes);
        String overlayHash = hash(overlayBytes);
        Files.write(sources.resolve(baseHash), baseBytes);
        Files.write(sources.resolve(overlayHash), overlayBytes);
        CompilerInput.SourceAsset base = new CompilerInput.SourceAsset(
            "theatron:wand", "base", "texture", baseHash, baseBytes.length,
            "image/png", "private/base", null, "layer0");
        CompilerInput.SourceAsset overlay = new CompilerInput.SourceAsset(
            "theatron:wand", "overlay", "texture", overlayHash, overlayBytes.length,
            "image/png", "private/overlay", null, "layer1");
        Path output = Files.createDirectory(temporary.resolve("layer-output"));

        new ResourcePackCompiler().compile(
            input("paper-1.21.4", List.of(overlay, base), List.of()),
            sources,
            output);

        try (ZipFile zip = new ZipFile(output.resolve("pack.zip").toFile())) {
            assertArrayEquals(baseBytes, zip.getInputStream(
                zip.getEntry("assets/theatron/textures/item/wand.png")).readAllBytes());
            assertArrayEquals(overlayBytes, zip.getInputStream(
                zip.getEntry("assets/theatron/textures/item/wand_layer1.png")).readAllBytes());
            JsonObject model = JsonParser.parseString(new String(zip.getInputStream(
                zip.getEntry("assets/theatron/models/item/wand.json")).readAllBytes(), StandardCharsets.UTF_8))
                .getAsJsonObject();
            assertEquals("theatron:item/wand", model.getAsJsonObject("textures").get("layer0").getAsString());
            assertEquals("theatron:item/wand_layer1", model.getAsJsonObject("textures").get("layer1").getAsString());
        }
    }

    @Test
    void mergesAnUploadedBasePackBelowGeneratedOverrides() throws Exception {
        Path sources = Files.createDirectory(temporary.resolve("base-pack-sources"));
        byte[] baseZip = zip(
            "pack.mcmeta", "{\"pack\":{\"pack_format\":1,\"description\":\"old\"}}".getBytes(StandardCharsets.UTF_8),
            "assets/minecraft/textures/block/stone.png", "base-stone".getBytes(StandardCharsets.UTF_8),
            "assets/theatron/models/item/wand.json", "{\"parent\":\"old\"}".getBytes(StandardCharsets.UTF_8)
        );
        String baseHash = hash(baseZip);
        Files.write(sources.resolve(baseHash), baseZip);
        CompilerInput.SourceAsset base = new CompilerInput.SourceAsset(
            "theatron:server-resource-pack/base", "base-pack", "base-pack", baseHash,
            baseZip.length, "application/zip", "private/base.zip", null, null);
        Path output = Files.createDirectory(temporary.resolve("base-pack-output"));

        new ResourcePackCompiler().compile(
            input("paper-1.21.4", List.of(base), List.of()), sources, output);

        try (ZipFile zip = new ZipFile(output.resolve("pack.zip").toFile())) {
            assertArrayEquals("base-stone".getBytes(StandardCharsets.UTF_8), zip.getInputStream(
                zip.getEntry("assets/minecraft/textures/block/stone.png")).readAllBytes());
            JsonObject generatedModel = JsonParser.parseString(new String(zip.getInputStream(
                zip.getEntry("assets/theatron/models/item/wand.json")).readAllBytes(), StandardCharsets.UTF_8))
                .getAsJsonObject();
            assertEquals("minecraft:item/generated", generatedModel.get("parent").getAsString());
            JsonObject metadata = JsonParser.parseString(new String(zip.getInputStream(
                zip.getEntry("pack.mcmeta")).readAllBytes(), StandardCharsets.UTF_8)).getAsJsonObject();
            assertEquals(46, metadata.getAsJsonObject("pack").get("pack_format").getAsInt());
        }
    }

    @Test
    void acceptsAnUploadedBasePackDeclaringOnlyAFormatRange() throws Exception {
        Path sources = Files.createDirectory(temporary.resolve("format-range-sources"));
        byte[] baseZip = zip(
            "pack.mcmeta", "{\"pack\":{\"description\":\"stitch\",\"min_format\":[75,0],\"max_format\":[76,0]}}"
                .getBytes(StandardCharsets.UTF_8),
            "assets/minecraft/textures/block/stone.png", "base-stone".getBytes(StandardCharsets.UTF_8)
        );
        String baseHash = hash(baseZip);
        Files.write(sources.resolve(baseHash), baseZip);
        CompilerInput.SourceAsset base = new CompilerInput.SourceAsset(
            "theatron:server-resource-pack/base", "base-pack", "base-pack", baseHash,
            baseZip.length, "application/zip", "private/base.zip", null, null);
        Path output = Files.createDirectory(temporary.resolve("format-range-output"));

        new ResourcePackCompiler().compile(
            input("paper-1.21.4", List.of(base), List.of()), sources, output);

        try (ZipFile zip = new ZipFile(output.resolve("pack.zip").toFile())) {
            assertArrayEquals("base-stone".getBytes(StandardCharsets.UTF_8), zip.getInputStream(
                zip.getEntry("assets/minecraft/textures/block/stone.png")).readAllBytes());
        }
    }

    @Test
    void rejectsAnUploadedBasePackWithNeitherPackFormatNorFormatRange() throws Exception {
        Path sources = Files.createDirectory(temporary.resolve("no-format-sources"));
        byte[] baseZip = zip(
            "pack.mcmeta", "{\"pack\":{\"description\":\"no format declared\"}}".getBytes(StandardCharsets.UTF_8)
        );
        String baseHash = hash(baseZip);
        Files.write(sources.resolve(baseHash), baseZip);
        CompilerInput.SourceAsset base = new CompilerInput.SourceAsset(
            "theatron:server-resource-pack/base", "base-pack", "base-pack", baseHash,
            baseZip.length, "application/zip", "private/base.zip", null, null);

        assertEquals("base-pack.metadata", assertThrows(CompilationException.class, () ->
            new ResourcePackCompiler().compile(
                input("paper-1.21.4", List.of(base), List.of()), sources,
                Files.createDirectory(temporary.resolve("no-format-output")))).code());
    }

    @Test
    void compilesAnUploadedBasePackWithoutGeneratedContent() throws Exception {
        Path sources = Files.createDirectory(temporary.resolve("base-only-sources"));
        byte[] baseZip = zip(
            "pack.mcmeta", "{\"pack\":{\"pack_format\":1,\"description\":\"old\"}}".getBytes(StandardCharsets.UTF_8),
            "assets/minecraft/textures/block/stone.png", "base-stone".getBytes(StandardCharsets.UTF_8)
        );
        String baseHash = hash(baseZip);
        Files.write(sources.resolve(baseHash), baseZip);
        CompilerInput.SourceAsset base = new CompilerInput.SourceAsset(
            "theatron:server-resource-pack/base", "base-pack", "base-pack", baseHash,
            baseZip.length, "application/zip", "private/base.zip", null, null);
        Path output = Files.createDirectory(temporary.resolve("base-only-output"));

        new ResourcePackCompiler().compile(
            input("paper-1.21.4", List.of(base), List.of(), List.of()), sources, output);

        try (ZipFile zip = new ZipFile(output.resolve("pack.zip").toFile())) {
            assertArrayEquals("base-stone".getBytes(StandardCharsets.UTF_8), zip.getInputStream(
                zip.getEntry("assets/minecraft/textures/block/stone.png")).readAllBytes());
            JsonObject metadata = JsonParser.parseString(new String(zip.getInputStream(
                zip.getEntry("pack.mcmeta")).readAllBytes(), StandardCharsets.UTF_8)).getAsJsonObject();
            assertEquals(46, metadata.getAsJsonObject("pack").get("pack_format").getAsInt());
        }
    }

    @Test
    void rejectsBasePacksWithoutRootMetadata() throws Exception {
        Path sources = Files.createDirectory(temporary.resolve("wrapped-pack-sources"));
        byte[] archive = zip(
            "wrapped/pack.mcmeta", "{\"pack\":{\"pack_format\":46}}".getBytes(StandardCharsets.UTF_8)
        );
        String archiveHash = hash(archive);
        Files.write(sources.resolve(archiveHash), archive);
        CompilerInput.SourceAsset base = new CompilerInput.SourceAsset(
            "theatron:server-resource-pack/base", "base-pack", "base-pack", archiveHash,
            archive.length, "application/zip", "private/base.zip", null, null);

        assertEquals("base-pack.metadata", assertThrows(CompilationException.class, () ->
            new ResourcePackCompiler().compile(
                input("paper-1.21.4", List.of(base), List.of()), sources,
                Files.createDirectory(temporary.resolve("wrapped-pack-output")))).code());
    }

    @Test
    void rejectsUnknownTargetsTamperedSourcesAndTraversal() throws Exception {
        Path sources = Files.createDirectory(temporary.resolve("sources"));
        ResourcePackCompiler compiler = new ResourcePackCompiler();
        assertEquals("target.unsupported", assertThrows(CompilationException.class, () -> compiler.compile(
            input("paper-nearby", List.of(), List.of()), sources,
            Files.createDirectory(temporary.resolve("unknown")))).code());

        byte[] bytes = "not-the-declared-bytes".getBytes();
        String declaredHash = hash("declared".getBytes());
        Files.write(sources.resolve(declaredHash), bytes);
        CompilerInput.SourceAsset tampered = new CompilerInput.SourceAsset(
            "theatron:wand", "texture", "texture", declaredHash, bytes.length,
            "image/png", "private/location", null, "layer0");
        assertEquals("source.integrity", assertThrows(CompilationException.class, () -> compiler.compile(
            input("paper-1.21.4", List.of(tampered), List.of()), sources,
            Files.createDirectory(temporary.resolve("tampered")))).code());

        byte[] equipmentBytes = "equipment".getBytes();
        String equipmentHash = hash(equipmentBytes);
        Files.write(sources.resolve(equipmentHash), equipmentBytes);
        CompilerInput.SourceAsset equipment = new CompilerInput.SourceAsset(
            "theatron:wand", "equipment", "equipment", equipmentHash, equipmentBytes.length,
            "application/json", "private/equipment", null, null);
        assertEquals("asset.unsupported-kind", assertThrows(CompilationException.class, () -> compiler.compile(
            input("paper-1.21.4", List.of(equipment), List.of()), sources,
            Files.createDirectory(temporary.resolve("unsupported-kind")))).code());

        byte[] hudBytes = "hud".getBytes();
        String hudHash = hash(hudBytes);
        Files.write(sources.resolve(hudHash), hudBytes);
        CompilerInput.SourceAsset traversal = new CompilerInput.SourceAsset(
            "theatron:hud/default", "hud", "hud", hudHash, hudBytes.length,
            "image/png", "private/hud", "../outside.png", null);
        assertEquals("path.traversal", assertThrows(CompilationException.class, () -> compiler.compile(
            input("paper-1.21.4", List.of(traversal), List.of(hudResource())), sources,
            Files.createDirectory(temporary.resolve("traversal")))).code());
    }

    @Test
    void commandBoundaryEmitsStableMachineReadableDiagnostics() throws Exception {
        Path inputFile = temporary.resolve("input.json");
        Path sources = Files.createDirectory(temporary.resolve("cli-sources"));
        Path output = Files.createDirectory(temporary.resolve("cli-output"));
        Files.writeString(inputFile, new com.google.gson.Gson().toJson(
            input("paper-nearby", List.of(), List.of())), StandardCharsets.UTF_8);
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();

        int status = CompilerMain.run(
            new String[] {inputFile.toString(), sources.toString(), output.toString()},
            new PrintStream(bytes, true, StandardCharsets.UTF_8));

        JsonObject failure = JsonParser.parseString(bytes.toString(StandardCharsets.UTF_8)).getAsJsonObject();
        assertEquals(2, status);
        assertEquals(1, failure.get("schemaVersion").getAsInt());
        assertEquals("target.unsupported", failure.get("code").getAsString());
        assertEquals("exactTarget", failure.get("path").getAsString());
        assertTrue(!failure.get("message").getAsString().isBlank());
    }

    @ParameterizedTest
    @ValueSource(strings = {"minecraft:paper", "minecraft:diamond_sword", "minecraft:apple", "minecraft:stone"})
    void selectedBaseItemsAndExplicitModelCompileIndependentlyAndDeterministically(String material) throws Exception {
        Path sources = Files.createDirectory(temporary.resolve("sources"));
        byte[] texture = java.util.Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==");
        String textureHash = hash(texture);
        Files.write(sources.resolve(textureHash), texture);
        var resources = new java.util.ArrayList<CompilerInput.RuntimeResource>();
        var assets = new java.util.ArrayList<CompilerInput.SourceAsset>();
        for (int index = 0; index < 3; index++) {
            String key = "story:token" + index;
            JsonObject body = contentResource().body().deepCopy();
            body.getAsJsonObject("presentation").addProperty("key", "story:item/token" + index);
            JsonObject carrier = new JsonObject(); carrier.addProperty("material", material); body.add("carrier", carrier);
            resources.add(new CompilerInput.RuntimeResource(key, "theatron:content.item", 1, body, List.of("content"), List.of(textureHash)));
            assets.add(new CompilerInput.SourceAsset(key, "texture", "texture", textureHash, texture.length, "image/png", "private/texture", null, "layer0"));
        }
        byte[] model = "{\"parent\":\"minecraft:item/handheld\",\"textures\":{\"layer0\":\"story:item/token0\"}}".getBytes(StandardCharsets.UTF_8);
        String modelHash = hash(model); Files.write(sources.resolve(modelHash), model);
        assets.add(new CompilerInput.SourceAsset("story:token0", "model", "model", modelHash, model.length, "application/json", "private/model", null, null));
        var compiler = new ResourcePackCompiler();
        Path first = temporary.resolve("first"), second = temporary.resolve("second");
        compiler.compile(input("paper-1.21.4", assets, resources, List.of()), sources, first);
        java.util.Collections.reverse(resources); java.util.Collections.reverse(assets);
        compiler.compile(input("paper-1.21.4", assets, resources, List.of()), sources, second);
        assertArrayEquals(Files.readAllBytes(first.resolve("pack.zip")), Files.readAllBytes(second.resolve("pack.zip")));
        try (ZipFile zip = new ZipFile(first.resolve("pack.zip").toFile())) {
            for (int index = 0; index < 3; index++) assertNotNull(zip.getEntry("assets/story/items/item/token" + index + ".json"));
            JsonObject generated = JsonParser.parseString(new String(zip.getInputStream(zip.getEntry("assets/story/models/item/token0.json")).readAllBytes(), StandardCharsets.UTF_8)).getAsJsonObject();
            assertEquals("minecraft:item/handheld", generated.get("parent").getAsString());
        }
        resources.removeIf(resource -> resource.key().equals("story:token1"));
        assets.removeIf(asset -> asset.ownerKey().equals("story:token1"));
        Path removed = temporary.resolve("removed");
        compiler.compile(input("paper-1.21.4", assets, resources, List.of()), sources, removed);
        try (ZipFile zip = new ZipFile(removed.resolve("pack.zip").toFile())) {
            assertNull(zip.getEntry("assets/story/items/item/token1.json"));
            assertNotNull(zip.getEntry("assets/story/items/item/token0.json"));
        }
    }

    @Test
    void blockbenchGeometryCompilesWithMultiplePngsAndOwnedPaths() throws Exception {
        Path sources = Files.createDirectory(temporary.resolve("sources"));
        byte[] texture = java.util.Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==");
        byte[] model = Files.readAllBytes(Path.of("../../packages/shared-types/fixtures/item-presentation/altar2.json"));
        String textureHash = hash(texture), modelHash = hash(model);
        Files.write(sources.resolve(textureHash), texture);
        Files.write(sources.resolve(modelHash), model);
        var resource = contentResource();
        var assets = List.of(
            new CompilerInput.SourceAsset(resource.key(), "texture", "texture", textureHash, texture.length, "image/png", "private/texture", null, "layer0"),
            new CompilerInput.SourceAsset(resource.key(), "texture_1", "texture", textureHash, texture.length, "image/png", "private/texture", null, "layer1"),
            new CompilerInput.SourceAsset(resource.key(), "model", "model", modelHash, model.length, "application/json", "private/model", null, null));
        Path output = temporary.resolve("output");
        new ResourcePackCompiler().compile(input("paper-1.21.4", assets, List.of(resource), List.of()), sources, output);
        String key = resource.body().getAsJsonObject("presentation").get("key").getAsString();
        String[] parts = key.split(":", 2);
        try (ZipFile zip = new ZipFile(output.resolve("pack.zip").toFile())) {
            JsonObject emitted = JsonParser.parseString(new String(zip.getInputStream(zip.getEntry("assets/" + parts[0] + "/models/" + parts[1] + ".json")).readAllBytes(), StandardCharsets.UTF_8)).getAsJsonObject();
            assertEquals(21, emitted.getAsJsonArray("elements").size());
            assertEquals(key, emitted.getAsJsonObject("textures").get("layer0").getAsString());
            assertEquals(key + "_layer1", emitted.getAsJsonObject("textures").get("layer1").getAsString());
            assertEquals(key + "_layer1", emitted.getAsJsonObject("textures").get("particle").getAsString());
            assertNotNull(zip.getEntry("assets/" + parts[0] + "/textures/" + parts[1] + ".png"));
            assertFalse(emitted.toString().contains("Downloads"));
        }
    }

    @Test
    void maximumAuthoredPathLeavesRoomForTheCompilerPrefix() throws Exception {
        String namespace = "n".repeat(32), path = "p".repeat(96);
        JsonObject body = contentResource().body().deepCopy();
        body.getAsJsonObject("presentation").addProperty("key", namespace + ":item/" + path);
        var resource = new CompilerInput.RuntimeResource(namespace + ":" + path, "theatron:content.item", 1, body, List.of("content"), List.of());
        Path sources = Files.createDirectory(temporary.resolve("sources"));
        Path output = temporary.resolve("output");
        new ResourcePackCompiler().compile(input("paper-1.21.4", List.of(), List.of(resource), List.of()), sources, output);
        try (ZipFile zip = new ZipFile(output.resolve("pack.zip").toFile())) {
            assertNotNull(zip.getEntry("assets/" + namespace + "/items/item/" + path + ".json"));
        }
    }

    private static CompilerInput input(
        String target,
        List<CompilerInput.SourceAsset> assets,
        List<CompilerInput.RuntimeResource> hud
    ) {
        return input(target, assets, List.of(contentResource()), hud);
    }

    private static CompilerInput input(
        String target,
        List<CompilerInput.SourceAsset> assets,
        List<CompilerInput.RuntimeResource> content,
        List<CompilerInput.RuntimeResource> hud
    ) {
        return new CompilerInput(
            1,
            target,
            "resource-pack-v1",
            PRESENTATION_HASH,
            MODULE_PLAN_HASH,
            !hud.isEmpty() || assets.stream().anyMatch(asset -> "base-pack".equals(asset.kind()))
                ? "required"
                : "optional",
            content,
            hud,
            assets,
            List.of());
    }

    private static CompilerInput.RuntimeResource contentResource() {
        JsonObject body = new JsonObject();
        body.addProperty("presentationInputHash", PRESENTATION_HASH);
        JsonObject presentation = new JsonObject();
        presentation.addProperty("key", "theatron:item/wand");
        presentation.addProperty("name", "Wand");
        body.add("presentation", presentation);
        return new CompilerInput.RuntimeResource(
            "theatron:wand", "theatron:content.item", 1, body, List.of("content"), List.of());
    }

    private static CompilerInput.RuntimeResource hudResource() {
        JsonObject body = new JsonObject();
        body.addProperty("presentationInputHash", PRESENTATION_HASH);
        return new CompilerInput.RuntimeResource(
            "theatron:hud/default", "theatron:hud.definition", 1, body, List.of("hud"), List.of());
    }

    private static String hash(byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }

    private static byte[] zip(Object... entries) throws Exception {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(bytes)) {
            for (int index = 0; index < entries.length; index += 2) {
                ZipEntry entry = new ZipEntry((String) entries[index]);
                zip.putNextEntry(entry);
                zip.write((byte[]) entries[index + 1]);
                zip.closeEntry();
            }
        }
        return bytes.toByteArray();
    }
}
