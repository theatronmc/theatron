package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.apeyron.theatron.api.runtime.RuntimeBedrockPackManifest;
import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.TreeSet;
import java.util.UUID;

final class RuntimePresentationCodec {

    private RuntimePresentationCodec() {}

    static String encode(Optional<RuntimeResourcePackManifest> resourcePack) {
        JsonObject root = new JsonObject();
        if (resourcePack.isEmpty()) {
            root.addProperty("type", "none");
            return CanonicalJson.serialize(root);
        }
        RuntimeResourcePackManifest pack = resourcePack.get();
        root.addProperty("artifactSha256", pack.artifactSha256());
        pack.bedrock().ifPresent(bedrock -> root.add("bedrock", encode(bedrock)));
        root.addProperty("minecraftSha1", pack.minecraftSha1());
        root.addProperty("packFormat", pack.packFormat());
        JsonArray keys = new JsonArray();
        pack.presentationKeys().forEach(keys::add);
        root.add("presentationKeys", keys);
        root.addProperty("prompt", pack.prompt());
        root.addProperty("required", pack.required());
        root.addProperty("sizeBytes", pack.sizeBytes());
        root.addProperty("type", "manifest");
        root.addProperty("uri", pack.uri().toString());
        root.addProperty("uuid", pack.uuid().toString());
        return CanonicalJson.serialize(root);
    }

    static Optional<RuntimeResourcePackManifest> decode(String json) {
        try {
            JsonObject root = JsonParser.parseString(json).getAsJsonObject();
            if (!CanonicalJson.serialize(root).equals(json)) throw new IllegalArgumentException();
            String type = root.get("type").getAsString();
            if ("none".equals(type) && root.size() == 1) return Optional.empty();
            if (!"manifest".equals(type) || root.size() != (root.has("bedrock") ? 11 : 10)) {
                throw new IllegalArgumentException();
            }
            TreeSet<String> keys = new TreeSet<>();
            root.getAsJsonArray("presentationKeys").forEach(value -> keys.add(value.getAsString()));
            return Optional.of(new RuntimeResourcePackManifest(
                UUID.fromString(root.get("uuid").getAsString()),
                URI.create(root.get("uri").getAsString()),
                root.get("minecraftSha1").getAsString(),
                root.get("artifactSha256").getAsString(),
                root.get("sizeBytes").getAsLong(),
                root.get("required").getAsBoolean(),
                root.get("prompt").getAsString(),
                root.get("packFormat").getAsInt(),
                keys,
                root.has("bedrock") ? Optional.of(decodeBedrock(root.getAsJsonObject("bedrock"))) : Optional.empty()));
        } catch (RuntimeException error) {
            throw new IllegalArgumentException("stored resource-pack metadata is invalid", error);
        }
    }

    private static JsonObject encode(RuntimeBedrockPackManifest bedrock) {
        JsonObject json = new JsonObject();
        json.addProperty("mappingsSha256", bedrock.mappingsSha256());
        json.addProperty("mappingsSizeBytes", bedrock.mappingsSizeBytes());
        json.addProperty("mappingsUri", bedrock.mappingsUri().toString());
        json.addProperty("sha256", bedrock.sha256());
        json.addProperty("sizeBytes", bedrock.sizeBytes());
        json.addProperty("uri", bedrock.uri().toString());
        json.addProperty("uuid", bedrock.uuid().toString());
        JsonArray version = new JsonArray();
        bedrock.version().forEach(version::add);
        json.add("version", version);
        return json;
    }

    private static RuntimeBedrockPackManifest decodeBedrock(JsonObject json) {
        if (json.size() != 8) throw new IllegalArgumentException();
        List<Integer> version = new ArrayList<>();
        json.getAsJsonArray("version").forEach(part -> version.add(part.getAsInt()));
        return new RuntimeBedrockPackManifest(
            URI.create(json.get("uri").getAsString()),
            json.get("sha256").getAsString(),
            json.get("sizeBytes").getAsLong(),
            UUID.fromString(json.get("uuid").getAsString()),
            version,
            URI.create(json.get("mappingsUri").getAsString()),
            json.get("mappingsSha256").getAsString(),
            json.get("mappingsSizeBytes").getAsLong());
    }
}
