package com.apeyron.theatron.module.citizens;

import com.apeyron.theatron.api.ModuleContext;
import com.google.gson.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.*;
import org.bukkit.Bukkit;
import org.bukkit.entity.EntityType;

/** Live Citizens/Paper support overlay on the canonical sprint-28 descriptor inventory. */
final class NpcCapabilityReporter {
    private static final Gson JSON = new GsonBuilder().disableHtmlEscaping().create();
    private final ModuleContext context;
    private final String providerVersion;
    private final List<Descriptor> descriptors;

    NpcCapabilityReporter(ModuleContext context, String providerVersion) {
        this.context = context;
        this.providerVersion = providerVersion;
        this.descriptors = loadDescriptors();
    }

    void report() {
        context.mainThread().execute(() -> {
            try { context.send("npc.capabilities", catalog()); }
            catch (Exception error) { context.logger().warning("Could not report NPC capabilities: " + error.getMessage()); }
        });
    }

    JsonObject catalog() throws Exception {
        JsonObject catalog = new JsonObject();
        catalog.addProperty("schemaVersion", 1);
        catalog.addProperty("minecraftVersion", Bukkit.getMinecraftVersion());
        catalog.addProperty("provider", "Citizens");
        catalog.addProperty("providerVersion", providerVersion);
        catalog.addProperty("generatedAt", Instant.now().toString());
        catalog.addProperty("entityTypeCatalogVersion", NpcEntityTypeCatalog.version());
        catalog.addProperty("entityTypeCatalogHash", NpcEntityTypeCatalog.hash());
        catalog.add("entityTypeDescriptors", NpcEntityTypeCatalog.descriptors());
        JsonArray entityTypes = new JsonArray();
        NpcEntityTypeCatalog.keys().forEach(entityTypes::add);
        catalog.add("entityTypes", entityTypes);
        JsonArray properties = new JsonArray();
        for (Descriptor descriptor : descriptors) {
            JsonObject property = new JsonObject();
            property.addProperty("key", descriptor.key());
            property.addProperty("label", descriptor.label());
            property.addProperty("section", descriptor.section());
            property.addProperty("group", descriptor.group());
            property.addProperty("valueKind", descriptor.valueKind());
            property.addProperty("sourceCapability", descriptor.sourceCapability());
            property.addProperty("runtimeCost", descriptor.runtimeCost());
            if (NpcRuntimeCapabilityRegistry.executable(descriptor.key())) property.addProperty("support", "editable");
            else {
                property.addProperty("support", "unsupported-with-reason");
                property.addProperty("reason", NpcRuntimeCapabilityRegistry.unsupportedReason(descriptor.key()));
            }
            if (!descriptor.entityTypes().isEmpty()) {
                JsonArray types = new JsonArray(); descriptor.entityTypes().forEach(types::add); property.add("entityTypes", types);
            }
            properties.add(property);
        }
        catalog.add("properties", properties);
        JsonObject registries = new JsonObject(); registries.add("minecraft:entity_type", entityTypes.deepCopy());
        catalog.add("registries", registries);
        Set<String> sources = new TreeSet<>(); descriptors.forEach(descriptor -> sources.add(descriptor.sourceCapability()));
        JsonArray capabilities = new JsonArray();
        for (String source : sources) {
            boolean available = descriptors.stream().anyMatch(descriptor ->
                descriptor.sourceCapability().equals(source) && NpcRuntimeCapabilityRegistry.executable(descriptor.key()));
            JsonObject capability = new JsonObject(); capability.addProperty("id", source);
            capability.addProperty("version", 1); capability.addProperty("available", available);
            if (!available) capability.addProperty("reason", "Adapter runtime non implementato per questo provider.");
            capabilities.add(capability);
        }
        catalog.add("capabilities", capabilities);
        JsonObject canonical = catalog.deepCopy(); canonical.remove("generatedAt");
        catalog.addProperty("hash", sha256(JSON.toJson(canonical)));
        return catalog;
    }

    private static List<Descriptor> loadDescriptors() {
        InputStream stream = NpcCapabilityReporter.class.getResourceAsStream("/npc-capabilities.tsv");
        if (stream == null) throw new IllegalStateException("Missing npc-capabilities.tsv");
        List<Descriptor> result = new ArrayList<>();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            for (String line; (line = reader.readLine()) != null;) {
                if (line.isBlank() || line.startsWith("#")) continue;
                String[] fields = line.split("\\t", -1);
                // The entity-type column is optional. A final empty TSV cell may be absent on the
                // last physical line after resource filtering; seven fields therefore means the
                // same thing as an eighth empty field, never a malformed capability.
                if (fields.length < 7 || fields.length > 8) throw new IllegalStateException("Invalid NPC descriptor row: " + line);
                result.add(new Descriptor(fields[0], fields[1], fields[2], fields[3], fields[4], fields[5], fields[6],
                    fields.length == 7 || fields[7].isBlank() ? List.of() : List.of(fields[7].split(","))));
            }
        } catch (IOException error) { throw new UncheckedIOException(error); }
        if (result.size() != 272) throw new IllegalStateException("NPC descriptor inventory must contain exactly 272 rows, found " + result.size());
        return List.copyOf(result);
    }

    private static String sha256(String value) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
            .digest(value.getBytes(StandardCharsets.UTF_8)));
    }
    private record Descriptor(String key, String label, String section, String group,
                              String valueKind, String sourceCapability, String runtimeCost,
                              List<String> entityTypes) {}
}
