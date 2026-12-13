package com.apeyron.theatron.packcompiler;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.TimeoutException;

/**
 * The Bedrock Pack of a build with Bedrock Support on (ADR-0152): `bedrock.mcpack` and its Bedrock Item Mappings,
 * `bedrock-mappings.json` (Geyser custom items v2), over the converted uploaded pack when the server has one. Same input,
 * same bytes: a time overrun, the uploaded pack's conversion cut at its own budget included, fails the whole half, so a
 * pack that depends on how busy the worker was is never published (the engine re-attempts on the next publication). It
 * never fails the Java pack: an Item that cannot be converted is skipped with its reason, a conversion that fails for a
 * reason of its input (too large, no vanilla pack on the worker, too many unreadable files) only leaves its layer out with
 * that reason in its report, and a failure of the whole half, an `Error` or an overrun included, leaves no Bedrock files.
 */
final class BedrockPack {
    static final String PACK_FILE = "bedrock.mcpack";
    static final String MAPPINGS_FILE = "bedrock-mappings.json";
    /**
     * How long after the compile began the Bedrock half may still start an Item, and by when the uploaded pack's
     * conversion ends. The managed compiler stops the JVM at shared-types `RESOURCE_PACK_COMPILER_BUDGET_MS.central`; the
     * rest is for the last Item and the pack's files.
     */
    static final Duration BUDGET = Duration.ofSeconds(60);
    static final String TOOK_TOO_LONG = "it took too long";
    private static final String NAME_CLASH = "Its Bedrock files clash with another Item's.";

    private BedrockPack() {}

    /** `conversion` is null for a build without an uploaded pack, and its report is then absent. */
    static BedrockOutput build(List<CompiledItem> items, BedrockConversion.Request conversion, Path output, Instant deadline) {
        Path pack = output.resolve(PACK_FILE);
        Path mappings = output.resolve(MAPPINGS_FILE);
        try {
            return write(items, conversion, output, pack, mappings, deadline);
        } catch (Throwable failure) {
            ResourcePackCompiler.deleteQuietly(pack);
            ResourcePackCompiler.deleteQuietly(mappings);
            String message = BedrockOutput.failure("The Bedrock Pack could not be built: ", failure);
            return BedrockOutput.failed(message, conversion == null ? null : BedrockOutput.Conversion.failed(message));
        }
    }

    private static BedrockOutput write(List<CompiledItem> items, BedrockConversion.Request conversion, Path output, Path pack,
                                       Path mappings, Instant deadline) throws IOException, TimeoutException, InterruptedException {
        Map<String, byte[]> entries = new TreeMap<>();
        Map<String, String> icons = new TreeMap<>();
        Map<String, JsonArray> definitions = new TreeMap<>();
        List<BedrockOutput.Item> outcomes = new ArrayList<>();
        for (CompiledItem item : items.stream().sorted(Comparator.comparing(CompiledItem::key)).toList()) {
            if (Instant.now().isAfter(deadline)) throw new TimeoutException(TOOK_TOO_LONG);
            try {
                BedrockItem.Converted converted = BedrockItem.convert(item);
                if (converted.files().keySet().stream().anyMatch(entries::containsKey)) throw new BedrockItem.Skipped(NAME_CLASH);
                entries.putAll(converted.files());
                icons.putAll(converted.icons());
                JsonArray carrier = definitions.computeIfAbsent(item.material(), ignored -> new JsonArray());
                converted.definitions().forEach(carrier::add);
                outcomes.add(new BedrockOutput.Item(item.key(),
                    converted.reasons().isEmpty() ? BedrockOutput.MAPPED : BedrockOutput.MAPPED_WITH_DIFFERENCES,
                    converted.reasons()));
            } catch (BedrockItem.Skipped skipped) {
                outcomes.add(new BedrockOutput.Item(item.key(), BedrockOutput.SKIPPED, List.of(skipped.getMessage())));
            } catch (RuntimeException unconvertible) {
                outcomes.add(new BedrockOutput.Item(item.key(), BedrockOutput.SKIPPED, List.of(BedrockItem.UNCONVERTIBLE)));
            }
        }
        entries.put("textures/item_texture.json", Json.bytes(itemTextures(icons)));
        BedrockOutput.Conversion report = null;
        if (conversion != null) {
            // The lowest layer: a path Theatron's own files already hold stays theirs, as on Java.
            BedrockConversion.Result converted = BedrockConversion.convert(conversion, deadline);
            Set<String> overridden = new HashSet<>();
            converted.files().forEach((path, bytes) -> {
                if (entries.putIfAbsent(path, bytes) != null) overridden.add(path);
            });
            report = converted.report(overridden);
        }
        String content = contentHash(entries);
        String headerUuid = ResourcePackCompiler.deterministicUuid(sha256("header\n" + content)).toString();
        String moduleUuid = ResourcePackCompiler.deterministicUuid(sha256("module\n" + content)).toString();
        List<Integer> version = List.of(1, Integer.parseInt(content.substring(0, 4), 16), Integer.parseInt(content.substring(4, 8), 16));
        entries.put("manifest.json", Json.bytes(manifest(headerUuid, moduleUuid, version)));
        byte[] mappingBytes = Json.bytes(mappings(definitions));
        Path temporaryPack = Files.createTempFile(output, ".bedrock-", ".mcpack");
        Path temporaryMappings = Files.createTempFile(output, ".bedrock-", ".json");
        try {
            DeterministicZip.write(entries, temporaryPack);
            long size = Files.size(temporaryPack);
            if (size > ResourcePackCompiler.MAX_OUTPUT_BYTES) throw new IOException("the pack exceeds " + ResourcePackCompiler.MAX_OUTPUT_BYTES + " bytes");
            String sha256 = ResourcePackCompiler.hash(temporaryPack, "SHA-256");
            Files.write(temporaryMappings, mappingBytes);
            ResourcePackCompiler.moveCompletedPack(temporaryPack, pack);
            ResourcePackCompiler.moveCompletedPack(temporaryMappings, mappings);
            return new BedrockOutput(new BedrockOutput.Pack(sha256, size, headerUuid, version,
                ResourcePackCompiler.hash(mappingBytes, "SHA-256"), mappingBytes.length), outcomes, null, report);
        } finally {
            Files.deleteIfExists(temporaryPack);
            Files.deleteIfExists(temporaryMappings);
        }
    }

    private static JsonObject itemTextures(Map<String, String> icons) {
        JsonObject data = new JsonObject();
        icons.forEach((key, path) -> {
            JsonObject texture = new JsonObject();
            texture.addProperty("textures", path);
            data.add(key, texture);
        });
        JsonObject atlas = new JsonObject();
        atlas.addProperty("resource_pack_name", BedrockItem.NAMESPACE);
        atlas.addProperty("texture_name", "atlas.items");
        atlas.add("texture_data", data);
        return atlas;
    }

    /** Bedrock clients cache a pack by UUID and version: both follow the content, so changed art is always fetched. */
    private static JsonObject manifest(String headerUuid, String moduleUuid, List<Integer> version) {
        JsonObject header = new JsonObject();
        header.addProperty("name", "Theatron");
        header.addProperty("description", "Theatron Custom Items");
        header.addProperty("uuid", headerUuid);
        header.add("version", integers(version));
        header.add("min_engine_version", integers(List.of(1, 21, 0)));
        JsonObject module = new JsonObject();
        module.addProperty("type", "resources");
        module.addProperty("description", "Theatron Custom Items");
        module.addProperty("uuid", moduleUuid);
        module.add("version", integers(version));
        JsonArray modules = new JsonArray();
        modules.add(module);
        JsonObject manifest = new JsonObject();
        manifest.addProperty("format_version", 2);
        manifest.add("header", header);
        manifest.add("modules", modules);
        return manifest;
    }

    private static JsonObject mappings(Map<String, JsonArray> definitions) {
        JsonObject items = new JsonObject();
        definitions.forEach(items::add);
        JsonObject root = new JsonObject();
        root.addProperty("format_version", 2);
        root.add("items", items);
        return root;
    }

    private static String contentHash(Map<String, byte[]> entries) {
        StringBuilder listing = new StringBuilder();
        entries.forEach((path, bytes) -> listing.append(path).append(' ').append(ResourcePackCompiler.hash(bytes, "SHA-256")).append('\n'));
        return sha256(listing.toString());
    }

    private static String sha256(String text) {
        return ResourcePackCompiler.hash(text.getBytes(StandardCharsets.UTF_8), "SHA-256");
    }

    private static JsonArray integers(List<Integer> values) {
        JsonArray array = new JsonArray();
        values.forEach(array::add);
        return array;
    }
}
