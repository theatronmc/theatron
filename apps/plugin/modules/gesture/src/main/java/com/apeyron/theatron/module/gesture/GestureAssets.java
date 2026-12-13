package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * The active pack's compiled clip set, keyed by clip id, and the UV index that dresses any skin
 * (ADR-0112), with the plan's player-emote decision the publication froze (ADR-0116 §6).
 */
record GestureAssets(String deploymentId, String packHash, UUID packId, Map<String, CompiledGesture> clips,
    SkinIndex skinIndex, boolean playerEmotes) {
    private static final String ROOT = "assets/theatron/gesture/artifacts/";
    /** Names how the pack's clip set was built from several source bundles (ADR-0111). */
    static final String SET_COMPILER_VERSION = "gesture-compiler-v2";
    /** The rig and clip artifact format, unchanged by the multi-bundle set. */
    static final String ARTIFACT_COMPILER_VERSION = "gesture-compiler-v1";

    GestureAssets {
        clips = java.util.Collections.unmodifiableMap(new java.util.TreeMap<>(clips));
        if (!clips.containsKey(com.apeyron.theatron.api.gesture.GestureIds.TALK) || skinIndex == null) throw invalid();
    }

    static GestureAssets decode(RuntimeMaterializationContext context, JsonObject binding, byte[] zipBytes) throws Exception {
        RuntimeResourcePackManifest pack = context.resourcePack().orElseThrow(() -> new IllegalArgumentException("Gesture requires a bound pack"));
        if (zipBytes.length != pack.sizeBytes() || !hash("SHA-256", zipBytes).equals(pack.artifactSha256())
            || !hash("SHA-1", zipBytes).equals(pack.minecraftSha1())
            || !context.presentationInputHash().equals(binding.get("presentationInputHash").getAsString())) throw invalid();
        Map<String, byte[]> artifacts = new HashMap<>();
        Set<String> paths = new HashSet<>();
        long expanded = 0;
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(zipBytes))) {
            for (ZipEntry entry; (entry = zip.getNextEntry()) != null;) {
                String path = entry.getName();
                if (!safePath(path) || !paths.add(path) || paths.size() > 65_536) throw invalid();
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                int size = 0;
                boolean retained = path.startsWith(ROOT);
                for (int read; (read = zip.read(buffer)) >= 0;) {
                    size += read;
                    expanded += read;
                    if (size > 32 * 1024 * 1024 || expanded > RuntimeResourcePackManifest.MAX_SIZE_BYTES
                        || retained && size > 4 * 1024 * 1024) throw invalid();
                    if (retained) bytes.write(buffer, 0, read);
                }
                if (retained) artifacts.put(path, bytes.toByteArray());
            }
        }
        JsonObject manifest = json(artifacts.get(ROOT + "manifest.json"));
        if (manifest.get("schemaVersion").getAsInt() != 2 || !"gesture".equals(manifest.get("owner").getAsString())
            || !context.exactTarget().equals(manifest.get("exactTarget").getAsString())
            || !SET_COMPILER_VERSION.equals(manifest.get("compilerVersion").getAsString())
            || !manifest.get("compilerVersion").equals(binding.get("compilerVersion"))
            || !sources(manifest.get("sources")) || !manifest.get("sources").equals(binding.get("sources"))) throw invalid();
        Set<String> kinds = new HashSet<>();
        for (var item : manifest.getAsJsonArray("artifacts")) {
            JsonObject identity = item.getAsJsonObject();
            String kind = identity.get("kind").getAsString();
            String path = identity.get("path").getAsString();
            byte[] bytes = artifacts.get(path);
            if (!Set.of("rig", "clips", "provenance", "skin-index").contains(kind) || !kinds.add(kind)
                || !path.equals(ROOT + kind + ".json") || bytes == null
                || bytes.length != identity.get("sizeBytes").getAsLong()
                || !hash("SHA-256", bytes).equals(identity.get("sha256").getAsString())) throw invalid();
        }
        if (kinds.size() != 4) throw invalid();
        for (String kind : List.of("rig", "clips")) {
            var value = json(artifacts.get(ROOT + kind + ".json"));
            if (value.get("compilerVersion") == null || !ARTIFACT_COMPILER_VERSION.equals(value.get("compilerVersion").getAsString())) throw invalid();
        }
        Map<String, CompiledGesture> clips = CompiledGesture.decode(json(artifacts.get(ROOT + "rig.json")), json(artifacts.get(ROOT + "clips.json")));
        SkinIndex skinIndex = SkinIndex.decode(json(artifacts.get(ROOT + "skin-index.json")), paths);
        return new GestureAssets(context.acquiredDeploymentId(), pack.artifactSha256(), pack.uuid(), clips, skinIndex,
            playerEmotes(binding));
    }

    /** Only an explicit {@code true} allows emotes: a bundle published without the decision has none. */
    private static boolean playerEmotes(JsonObject binding) {
        var value = binding.get("playerEmotes");
        return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isBoolean() && value.getAsBoolean();
    }

    /** One to 16 source bundle digests, ascending and unique, exactly as the engine bound them. */
    private static boolean sources(com.google.gson.JsonElement value) {
        if (value == null || !value.isJsonArray() || value.getAsJsonArray().isEmpty()
            || value.getAsJsonArray().size() > CompiledGesture.MAX_CLIPS) return false;
        String previous = "";
        for (var item : value.getAsJsonArray()) {
            if (!item.isJsonPrimitive() || !item.getAsJsonPrimitive().isString()) return false;
            String digest = item.getAsString();
            if (!digest.matches("[a-f0-9]{64}") || digest.compareTo(previous) <= 0) return false;
            previous = digest;
        }
        return true;
    }

    private static JsonObject json(byte[] bytes) {
        if (bytes == null || bytes.length > 4 * 1024 * 1024) throw invalid();
        int depth = 0;
        boolean string = false, escaped = false;
        for (byte value : bytes) {
            if (string) {
                if (escaped) escaped = false;
                else if (value == '\\') escaped = true;
                else if (value == '"') string = false;
            } else if (value == '"') string = true;
            else if (value == '{' || value == '[') { if (++depth > 32) throw invalid(); }
            else if (value == '}' || value == ']') depth--;
        }
        return JsonParser.parseString(new String(bytes, StandardCharsets.UTF_8)).getAsJsonObject();
    }

    private static boolean safePath(String path) {
        if (path.length() > 512 || path.startsWith("/") || path.contains("\\")) return false;
        for (String part : path.split("/", -1)) if (part.isEmpty() || part.equals(".") || part.equals("..")) return false;
        return true;
    }

    private static String hash(String algorithm, byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance(algorithm).digest(bytes));
    }

    private static IllegalArgumentException invalid() { return new IllegalArgumentException("Gesture artifact does not match its deployment and pack"); }
}
