package com.apeyron.theatron.module.citizens;

import com.google.gson.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import org.bukkit.Bukkit;
import org.bukkit.entity.EntityType;

/** Reads the shared 1.21.4 catalog used as the supported NPC subset on forward-compatible Paper. */
final class NpcEntityTypeCatalog {
    private static final Gson JSON = new GsonBuilder().disableHtmlEscaping().create();
    private static final JsonObject MANIFEST = load();
    private static final JsonArray ENTRIES = MANIFEST.getAsJsonArray("entries");
    private static final Set<String> KEYS = keys(ENTRIES);

    private NpcEntityTypeCatalog() {}

    static String version() { return MANIFEST.get("catalogVersion").getAsString(); }
    static String minecraftVersion() { return MANIFEST.get("minecraftVersion").getAsString(); }
    static String hash() { return MANIFEST.get("hash").getAsString(); }
    static JsonArray descriptors() { return ENTRIES.deepCopy(); }
    static Set<String> keys() { return KEYS; }
    static boolean contains(EntityType type) { return type != null && KEYS.contains(type.getKey().toString()); }

    static void assertSupportedByPaperRuntime() {
        Set<String> runtime = new TreeSet<>();
        Arrays.stream(EntityType.values())
            .filter(type -> type == EntityType.PLAYER || (type.isAlive() && type != EntityType.ARMOR_STAND))
            .map(type -> type.getKey().toString())
            .forEach(runtime::add);
        Set<String> unavailable = new TreeSet<>(KEYS);
        unavailable.removeAll(runtime);
        if (!unavailable.isEmpty()) {
            throw new IllegalStateException("NPC entity catalog " + version()
                + " contains types unavailable on Paper " + Bukkit.getMinecraftVersion()
                + ": " + unavailable);
        }
    }

    private static JsonObject load() {
        InputStream stream = NpcEntityTypeCatalog.class.getResourceAsStream("/npc-entity-types-1.21.4.json");
        if (stream == null) throw new IllegalStateException("Missing npc-entity-types-1.21.4.json");
        try (Reader reader = new InputStreamReader(stream, StandardCharsets.UTF_8)) {
            JsonObject manifest = JsonParser.parseReader(reader).getAsJsonObject();
            JsonArray entries = manifest.getAsJsonArray("entries");
            if (manifest.get("schemaVersion").getAsInt() != 1 || entries == null || entries.size() != 84) {
                throw new IllegalStateException("Invalid Paper 1.21.4 NPC entity catalog shape");
            }
            String actualHash = sha256(JSON.toJson(entries));
            if (!actualHash.equals(manifest.get("hash").getAsString())) {
                throw new IllegalStateException("NPC entity catalog hash mismatch: " + actualHash);
            }
            if (keys(entries).size() != entries.size()) throw new IllegalStateException("Duplicate NPC entity type key");
            return manifest;
        } catch (IOException error) {
            throw new UncheckedIOException(error);
        }
    }

    private static Set<String> keys(JsonArray entries) {
        Set<String> result = new TreeSet<>();
        entries.forEach(entry -> result.add(entry.getAsJsonObject().get("key").getAsString()));
        return Collections.unmodifiableSet(result);
    }

    private static String sha256(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception error) {
            throw new IllegalStateException("SHA-256 unavailable", error);
        }
    }
}
