package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.GestureIds;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class GestureAssetsTest {
    @Test void decodesTheWholeClipSetBoundToTheSameSourcesDeploymentPackAndTarget() throws Exception {
        byte[] pack = pack(fixture("clips.json"), manifest -> { });
        var context = context(pack, "paper-1.21.4");
        var assets = GestureAssets.decode(context, binding(), pack);
        assertEquals("acq_test", assets.deploymentId());
        assertEquals(hash("SHA-256", pack), assets.packHash());
        assertEquals(Set.of("theatron:backflip", "theatron:celebrate", "theatron:clap", "theatron:dab",
                "theatron:death", "theatron:floss", "theatron:moonwalk", "theatron:no", "theatron:point",
                "theatron:shrug", "theatron:six_seven", "theatron:take_l", GestureIds.TALK, "theatron:wave", "theatron:yes"),
            assets.clips().keySet());
        assertEquals(4000, assets.clips().get(GestureIds.TALK).durationMs());
        assertEquals(3417, assets.clips().get("theatron:take_l").durationMs());
        var dressed = assets.skinIndex().dress(new int[64 * 64], true);
        assertEquals(SkinIndexTest.visibleBones().size(), dressed.size(), "the compiled index dresses every visible bone");
        assertTrue(dressed.stream().allMatch(bone -> bone.colors().length > bone.floats().length && bone.floats().length > 0));

        var otherSources = binding();
        otherSources.add("sources", strings("b".repeat(64)));
        assertThrows(IllegalArgumentException.class, () -> GestureAssets.decode(context, otherSources, pack));
        var singleSource = binding();
        singleSource.remove("sources");
        singleSource.add("sourceSha256", sources().get(0));
        assertThrows(IllegalArgumentException.class, () -> GestureAssets.decode(context, singleSource, pack));
        var oldCompiler = binding();
        oldCompiler.addProperty("compilerVersion", "gesture-compiler-v1");
        assertThrows(IllegalArgumentException.class, () -> GestureAssets.decode(context, oldCompiler, pack));
        assertThrows(IllegalArgumentException.class, () -> GestureAssets.decode(context(pack, "paper-26.2"), binding(), pack));
        pack[pack.length - 1] ^= 1;
        assertThrows(IllegalArgumentException.class, () -> GestureAssets.decode(context, binding(), pack));
    }

    @Test void readsThePlayerEmoteDecisionTheBindingFroze() throws Exception {
        byte[] pack = pack(fixture("clips.json"), manifest -> { });
        var context = context(pack, "paper-1.21.4");
        assertFalse(GestureAssets.decode(context, binding(), pack).playerEmotes(), "a bundle published without the decision has none");
        var allowed = binding();
        allowed.addProperty("playerEmotes", true);
        assertTrue(GestureAssets.decode(context, allowed, pack).playerEmotes());
        var malformed = binding();
        malformed.addProperty("playerEmotes", "true");
        assertFalse(GestureAssets.decode(context, malformed, pack).playerEmotes(), "only an explicit boolean true allows them");
    }

    @Test void refusesAPackWhoseClipSetLacksTalk() throws Exception {
        JsonObject clips = JsonParser.parseString(new String(fixture("clips.json"), StandardCharsets.UTF_8)).getAsJsonObject();
        JsonArray set = clips.getAsJsonArray("clips");
        for (int i = set.size() - 1; i >= 0; i--)
            if (GestureIds.TALK.equals(set.get(i).getAsJsonObject().get("id").getAsString())) set.remove(i);
        byte[] pack = pack(clips.toString().getBytes(StandardCharsets.UTF_8), manifest -> { });
        assertThrows(IllegalArgumentException.class, () -> GestureAssets.decode(context(pack, "paper-1.21.4"), binding(), pack));
    }

    @Test void refusesTheSingleSourceManifestAndForeignArtifactFormats() throws Exception {
        JsonArray sources = sources();
        byte[] legacy = pack(fixture("clips.json"), manifest -> {
            manifest.addProperty("schemaVersion", 1);
            manifest.remove("sources");
            manifest.add("sourceSha256", sources.get(0));
        });
        assertThrows(IllegalArgumentException.class, () -> GestureAssets.decode(context(legacy, "paper-1.21.4"), binding(), legacy));
        byte[] unsorted = pack(fixture("clips.json"), manifest -> {
            JsonArray reversed = new JsonArray();
            for (int i = sources.size() - 1; i >= 0; i--) reversed.add(sources.get(i));
            manifest.add("sources", reversed);
        });
        var reversedBinding = binding();
        reversedBinding.add("sources", JsonParser.parseString(new String(entry(unsorted, "manifest.json"), StandardCharsets.UTF_8)).getAsJsonObject().get("sources"));
        assertThrows(IllegalArgumentException.class, () -> GestureAssets.decode(context(unsorted, "paper-1.21.4"), reversedBinding, unsorted));
        JsonObject clips = JsonParser.parseString(new String(fixture("clips.json"), StandardCharsets.UTF_8)).getAsJsonObject();
        clips.addProperty("compilerVersion", "gesture-compiler-v2");
        byte[] foreign = pack(clips.toString().getBytes(StandardCharsets.UTF_8), manifest -> { });
        assertThrows(IllegalArgumentException.class, () -> GestureAssets.decode(context(foreign, "paper-1.21.4"), binding(), foreign));
    }

    static JsonObject binding() throws Exception {
        JsonObject value = new JsonObject();
        value.addProperty("compilerVersion", "gesture-compiler-v2");
        value.add("sources", sources());
        value.addProperty("presentationInputHash", "c".repeat(64));
        return value;
    }

    static JsonArray sources() throws Exception {
        return JsonParser.parseString(new String(fixture("sources.json"), StandardCharsets.UTF_8)).getAsJsonObject().getAsJsonArray("sources");
    }

    static RuntimeMaterializationContext context(byte[] bytes, String target) throws Exception {
        return RuntimeMaterializationContext.verified("acq_test", "d".repeat(64), target, "c".repeat(64),
            new RuntimeResourcePackManifest(UUID.randomUUID(), URI.create("https://theatron-assets.s3.de.io.cloud.ovh.net/pack.zip"),
                hash("SHA-1", bytes), hash("SHA-256", bytes), bytes.length, true, "", 46, new TreeSet<>(),
                Optional.empty()));
    }

    static byte[] pack() throws Exception { return pack(fixture("clips.json"), manifest -> { }); }

    /**
     * A sealed pack as the engine builds it (manifest v2), optionally edited before sealing. The
     * skin index is the compiler's own output, so a layout drift between compiler and plugin fails here.
     */
    static byte[] pack(byte[] clips, Consumer<JsonObject> edit) throws Exception {
        String root = "assets/theatron/gesture/artifacts/";
        Map<String, byte[]> files = new TreeMap<>();
        for (String item : SkinIndexTest.paths(JsonParser.parseString(new String(fixture("skin-index.json"), StandardCharsets.UTF_8)).getAsJsonObject()))
            files.put(item, "{}".getBytes(StandardCharsets.UTF_8));
        JsonObject manifest = new JsonObject();
        manifest.addProperty("schemaVersion", 2);
        manifest.addProperty("owner", "gesture");
        manifest.addProperty("compilerVersion", "gesture-compiler-v2");
        manifest.add("sources", sources());
        manifest.addProperty("exactTarget", "paper-1.21.4");
        JsonArray artifacts = new JsonArray();
        for (String kind : new String[] { "rig", "clips", "provenance", "skin-index" }) {
            byte[] bytes = kind.equals("clips") ? clips : fixture(kind + ".json");
            String path = root + kind + ".json";
            files.put(path, bytes);
            JsonObject identity = new JsonObject();
            identity.addProperty("kind", kind);
            identity.addProperty("path", path);
            identity.addProperty("sha256", hash("SHA-256", bytes));
            identity.addProperty("sizeBytes", bytes.length);
            artifacts.add(identity);
        }
        manifest.add("artifacts", artifacts);
        edit.accept(manifest);
        files.put(root + "manifest.json", manifest.toString().getBytes(StandardCharsets.UTF_8));
        ByteArrayOutputStream result = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(result)) {
            for (var entry : files.entrySet()) {
                zip.putNextEntry(new ZipEntry(entry.getKey()));
                zip.write(entry.getValue());
                zip.closeEntry();
            }
        }
        return result.toByteArray();
    }

    private static byte[] entry(byte[] pack, String name) throws Exception {
        try (var zip = new java.util.zip.ZipInputStream(new java.io.ByteArrayInputStream(pack))) {
            for (ZipEntry entry; (entry = zip.getNextEntry()) != null;)
                if (entry.getName().endsWith("/" + name)) return zip.readAllBytes();
        }
        throw new AssertionError(name);
    }

    private static JsonArray strings(String... values) {
        JsonArray array = new JsonArray();
        for (String value : values) array.add(value);
        return array;
    }

    static byte[] fixture(String name) throws Exception {
        return Files.readAllBytes(Path.of(System.getProperty("theatron.gesture.fixtureRoot"), name));
    }

    private static String hash(String type, byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance(type).digest(bytes));
    }
}
