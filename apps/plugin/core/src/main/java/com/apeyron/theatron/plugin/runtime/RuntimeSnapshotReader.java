package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.JsonSyntaxException;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.TreeSet;

/**
 * Reads the provider-agnostic Runtime Snapshot JSON produced by the Engine.
 *
 * <p>The reader validates shape, canonical bytes and content hash. It does not write plaintext to
 * disk and performs enough work that callers must run it off Paper's main thread.
 */
public final class RuntimeSnapshotReader {

    public static final int FORMAT_VERSION = 1;
    public static final int MAX_SNAPSHOT_BYTES = 16 * 1024 * 1024;

    private final String expectedTarget;

    public RuntimeSnapshotReader() {
        this(null);
    }

    public RuntimeSnapshotReader(String expectedTarget) {
        this.expectedTarget = expectedTarget;
    }

    public RuntimeSnapshot read(OpenedDeploymentEnvelope envelope) throws DeploymentEnvelopeException {
        RuntimeThreadGuards.assertNotMainThread("hash runtime snapshot");
        if (!"runtime-snapshot".equals(envelope.verified().type())) {
            throw new DeploymentEnvelopeException("deployment is not a runtime snapshot");
        }
        byte[] plaintext = envelope.plaintext();
        if (plaintext.length > MAX_SNAPSHOT_BYTES) {
            throw new DeploymentEnvelopeException("runtime snapshot exceeds the supported size");
        }
        RuntimeMaterializationContext context = envelope.verified().materializationContext().orElseThrow(() ->
            new DeploymentEnvelopeException("deployment materialization context is missing"));
        if (expectedTarget != null && !expectedTarget.equals(context.exactTarget())) {
            throw new DeploymentEnvelopeException("deployment targets another plugin build");
        }
        String json = new String(plaintext, StandardCharsets.UTF_8);
        JsonObject root = parse(json);
        if (integer(root, "formatVersion") != FORMAT_VERSION) {
            throw new DeploymentEnvelopeException("runtime snapshot format is not supported");
        }
        JsonObject normalized = normalize(root);
        String canonical = CanonicalJson.serialize(normalized);
        byte[] canonicalBytes = canonical.getBytes(StandardCharsets.UTF_8);
        if (!java.util.Arrays.equals(canonicalBytes, plaintext)) {
            throw new DeploymentEnvelopeException("runtime snapshot is not canonical");
        }
        if (!sha256Hex(canonicalBytes).equals(envelope.verified().contentHash())) {
            throw new DeploymentEnvelopeException("runtime snapshot hash is not valid");
        }
        return toSnapshot(
            normalized,
            envelope.verified().contentHash(),
            context);
    }

    static JsonObject normalize(JsonObject input) throws DeploymentEnvelopeException {
        JsonObject out = new JsonObject();
        out.add("assets", normalizeAssets(array(input, "assets")));
        out.addProperty("formatVersion", integer(input, "formatVersion"));
        out.add("requiredCapabilities", requiredCapabilities(input));
        out.add("resources", normalizeResources(array(input, "resources")));
        return out;
    }

    private static JsonArray normalizeResources(JsonArray input) throws DeploymentEnvelopeException {
        List<JsonObject> resources = new ArrayList<>();
        for (JsonElement element : input) {
            if (!element.isJsonObject()) throw new DeploymentEnvelopeException("runtime resource is not valid");
            JsonObject source = element.getAsJsonObject();
            JsonObject resource = new JsonObject();
            resource.add("body", object(source, "body").deepCopy());
            if (source.has("assetHashes")) {
                resource.add("assetHashes", sortedUniqueStrings(array(source, "assetHashes")));
            }
            resource.addProperty("key", string(source, "key"));
            resource.addProperty("kind", string(source, "kind"));
            if (source.has("requiredCapabilities")) {
                resource.add("requiredCapabilities", sortedUniqueStrings(array(source, "requiredCapabilities")));
            }
            resource.addProperty("schemaVersion", integer(source, "schemaVersion"));
            resources.add(resource);
        }
        resources.sort(Comparator
            .comparing((JsonObject r) -> r.get("key").getAsString())
            .thenComparing(r -> r.get("kind").getAsString()));
        return toArray(resources);
    }

    private static JsonArray normalizeAssets(JsonArray input) throws DeploymentEnvelopeException {
        List<JsonObject> assets = new ArrayList<>();
        for (JsonElement element : input) {
            if (!element.isJsonObject()) throw new DeploymentEnvelopeException("runtime asset is not valid");
            JsonObject source = element.getAsJsonObject();
            JsonObject asset = new JsonObject();
            asset.addProperty("hash", string(source, "hash"));
            if (source.has("logicalPath")) asset.addProperty("logicalPath", string(source, "logicalPath"));
            asset.addProperty("mediaType", string(source, "mediaType"));
            asset.addProperty("sizeBytes", longValue(source, "sizeBytes"));
            assets.add(asset);
        }
        assets.sort(Comparator
            .comparing((JsonObject a) -> a.get("hash").getAsString())
            .thenComparing(a -> a.has("logicalPath") ? a.get("logicalPath").getAsString() : ""));
        return toArray(assets);
    }

    private static JsonArray requiredCapabilities(JsonObject input) throws DeploymentEnvelopeException {
        TreeSet<String> values = new TreeSet<>();
        if (input.has("requiredCapabilities")) {
            for (JsonElement element : array(input, "requiredCapabilities")) values.add(asString(element));
        }
        for (JsonElement resource : array(input, "resources")) {
            if (!resource.isJsonObject()) throw new DeploymentEnvelopeException("runtime resource is not valid");
            JsonObject object = resource.getAsJsonObject();
            if (!object.has("requiredCapabilities")) continue;
            for (JsonElement element : array(object, "requiredCapabilities")) values.add(asString(element));
        }
        JsonArray out = new JsonArray();
        values.forEach(out::add);
        return out;
    }

    private static RuntimeSnapshot toSnapshot(
        JsonObject normalized,
        String hash,
        RuntimeMaterializationContext materializationContext
    ) throws DeploymentEnvelopeException {
        List<RuntimeSnapshot.RuntimeResource> resources = new ArrayList<>();
        for (JsonElement element : normalized.getAsJsonArray("resources")) {
            JsonObject resource = element.getAsJsonObject();
            resources.add(new RuntimeSnapshot.RuntimeResource(
                string(resource, "key"),
                string(resource, "kind"),
                integer(resource, "schemaVersion"),
                object(resource, "body"),
                strings(resource.getAsJsonArray("requiredCapabilities")),
                strings(resource.getAsJsonArray("assetHashes"))));
        }
        List<RuntimeSnapshot.RuntimeSnapshotAsset> assets = new ArrayList<>();
        for (JsonElement element : normalized.getAsJsonArray("assets")) {
            JsonObject asset = element.getAsJsonObject();
            assets.add(new RuntimeSnapshot.RuntimeSnapshotAsset(
                string(asset, "hash"),
                string(asset, "mediaType"),
                longValue(asset, "sizeBytes"),
                asset.has("logicalPath") ? string(asset, "logicalPath") : null));
        }
        return new RuntimeSnapshot(
            integer(normalized, "formatVersion"),
            resources,
            assets,
            strings(normalized.getAsJsonArray("requiredCapabilities")),
            hash,
            materializationContext);
    }

    private static JsonObject parse(String json) throws DeploymentEnvelopeException {
        try {
            JsonElement parsed = JsonParser.parseString(json);
            if (!parsed.isJsonObject()) throw new DeploymentEnvelopeException("runtime snapshot is not valid JSON");
            return parsed.getAsJsonObject();
        } catch (JsonSyntaxException | IllegalStateException e) {
            throw new DeploymentEnvelopeException("runtime snapshot is not valid JSON", e);
        }
    }

    private static JsonArray sortedUniqueStrings(JsonArray input) throws DeploymentEnvelopeException {
        TreeSet<String> values = new TreeSet<>();
        for (JsonElement element : input) values.add(asString(element));
        JsonArray out = new JsonArray();
        values.forEach(out::add);
        return out;
    }

    private static List<String> strings(JsonArray input) throws DeploymentEnvelopeException {
        if (input == null) return List.of();
        List<String> out = new ArrayList<>();
        for (JsonElement element : input) out.add(asString(element));
        return List.copyOf(out);
    }

    private static JsonArray toArray(List<JsonObject> objects) {
        JsonArray out = new JsonArray();
        objects.forEach(out::add);
        return out;
    }

    private static JsonArray array(JsonObject source, String field) throws DeploymentEnvelopeException {
        JsonElement element = source.get(field);
        if (element == null || !element.isJsonArray()) {
            throw new DeploymentEnvelopeException("runtime snapshot field is missing: " + field);
        }
        return element.getAsJsonArray();
    }

    private static JsonObject object(JsonObject source, String field) throws DeploymentEnvelopeException {
        JsonElement element = source.get(field);
        if (element == null || !element.isJsonObject()) {
            throw new DeploymentEnvelopeException("runtime snapshot field is missing: " + field);
        }
        return element.getAsJsonObject();
    }

    private static String string(JsonObject source, String field) throws DeploymentEnvelopeException {
        JsonElement element = source.get(field);
        return asString(element);
    }

    private static String asString(JsonElement element) throws DeploymentEnvelopeException {
        if (element == null || !element.isJsonPrimitive() || !element.getAsJsonPrimitive().isString()) {
            throw new DeploymentEnvelopeException("runtime snapshot value is not valid");
        }
        String value = element.getAsString();
        if (value.isBlank()) throw new DeploymentEnvelopeException("runtime snapshot value is not valid");
        return value;
    }

    private static int integer(JsonObject source, String field) throws DeploymentEnvelopeException {
        JsonElement element = source.get(field);
        if (element == null || !element.isJsonPrimitive() || !element.getAsJsonPrimitive().isNumber()) {
            throw new DeploymentEnvelopeException("runtime snapshot field is missing: " + field);
        }
        return element.getAsInt();
    }

    private static long longValue(JsonObject source, String field) throws DeploymentEnvelopeException {
        JsonElement element = source.get(field);
        if (element == null || !element.isJsonPrimitive() || !element.getAsJsonPrimitive().isNumber()) {
            throw new DeploymentEnvelopeException("runtime snapshot field is missing: " + field);
        }
        return element.getAsLong();
    }

    private static String sha256Hex(byte[] bytes) throws DeploymentEnvelopeException {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(bytes);
            StringBuilder out = new StringBuilder(digest.length * 2);
            for (byte b : digest) out.append(String.format("%02x", b));
            return out.toString();
        } catch (GeneralSecurityException e) {
            throw new DeploymentEnvelopeException("runtime snapshot hash could not be checked", e);
        }
    }
}
