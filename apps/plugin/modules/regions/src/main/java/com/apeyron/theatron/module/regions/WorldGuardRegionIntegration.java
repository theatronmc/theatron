package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.region.RegionProvider;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.time.Instant;

/** Internal WorldGuard integration owned by the single public {@code regions} module. */
final class WorldGuardRegionIntegration {
    private static final int MAX_REGIONS = 512;
    private static final int MAX_VERTICES = 8_192;
    private static final int MAX_CATALOG_BYTES = 512 * 1024;
    private ModuleContext context;
    private Registration providerRegistration;
    private Registration catalogRegistration;
    private WorldGuardRegionProvider provider;

    WorldGuardRegionIntegration(ModuleContext context) {
        this.context = context;
    }

    void enable() {
        provider = new WorldGuardRegionProvider(
            new java.io.File(context.dataFolder(), "managed-regions.properties"), context.durableAsync());
        providerRegistration = context.capabilities().provide(RegionProvider.CAPABILITY, provider);
        catalogRegistration = context.frames().on("region.catalog.request", this::catalog);
        context.logger().info("Theatron Regions module enabled with the selected WorldGuard and WorldEdit providers");
    }

    void disable() {
        if (catalogRegistration != null) {
            catalogRegistration.close();
            catalogRegistration = null;
        }
        if (providerRegistration != null) {
            providerRegistration.close();
            providerRegistration = null;
        }
        provider = null;
        context.logger().info("Theatron WorldGuard Regions module disabled");
    }

    RegionProvider provider() {
        if (provider == null) throw new IllegalStateException("WorldGuard Region provider is not enabled");
        return provider;
    }

    private void catalog(JsonObject request) {
        String requestId = text(request, "requestId");
        String world = text(request, "world");
        if (requestId == null || world == null || provider == null) return;
        context.mainThread().execute(() -> catalogOnMainThread(requestId, world, text(request, "knownRevision")));
    }

    private void catalogOnMainThread(String requestId, String world, String knownRevision) {
        WorldGuardRegionProvider activeProvider = provider;
        if (activeProvider == null) {
            context.async().execute(() -> unavailable(requestId, world, "WorldGuard Region provider is unavailable"));
            return;
        }
        WorldGuardRegionProvider.CatalogCapture capture;
        try {
            capture = activeProvider.captureCatalog(world);
        } catch (RegionProvider.CatalogUnavailableException failure) {
            context.async().execute(() -> unavailable(requestId, world, truncate(failure.getMessage(), 500)));
            return;
        } catch (RuntimeException failure) {
            context.async().execute(() -> unavailable(requestId, world, "WorldGuard Region catalog observation failed"));
            return;
        }
        context.async().execute(() -> finishCatalog(requestId, world, knownRevision, activeProvider, capture));
    }

    private void finishCatalog(
        String requestId,
        String world,
        String knownRevision,
        WorldGuardRegionProvider activeProvider,
        WorldGuardRegionProvider.CatalogCapture capture
    ) {
        RegionProvider.CatalogSnapshot snapshot;
        try {
            snapshot = activeProvider.finishCatalog(capture);
        } catch (RuntimeException failure) {
            unavailable(requestId, world, "WorldGuard Region catalog encoding failed");
            return;
        }
        String refusal = refusal(snapshot);
        if (refusal != null) {
            unavailable(requestId, world, refusal);
            return;
        }
        if (knownRevision != null && knownRevision.equals(snapshot.revision())) {
            JsonObject unchanged = new JsonObject();
            unchanged.addProperty("requestId", requestId);
            unchanged.addProperty("world", world);
            unchanged.addProperty("revision", snapshot.revision());
            context.send("region.catalog.not-modified", unchanged);
            return;
        }
        JsonObject payload = new JsonObject();
        payload.addProperty("requestId", requestId);
        payload.addProperty("world", world);
        payload.addProperty("revision", snapshot.revision());
        payload.addProperty("observedAt", Instant.now().toString());
        JsonArray regions = new JsonArray();
        JsonArray warnings = new JsonArray();
        snapshot.warnings().forEach(warnings::add);
        for (RegionProvider.ObservedRegion observed : snapshot.regions()) regions.add(region(observed));
        payload.add("regions", regions);
        payload.add("warnings", warnings);
        if (payload.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8).length > MAX_CATALOG_BYTES) {
            unavailable(requestId, world, "Region catalog exceeds the 512 KiB frame limit");
            return;
        }
        context.send("region.catalog", payload);
    }

    private JsonObject region(RegionProvider.ObservedRegion value) {
        JsonObject out = new JsonObject();
        out.addProperty("providerId", value.providerId());
        if (value.authoredKey() != null) out.addProperty("authoredKey", value.authoredKey());
        if (value.authoredKey() != null) out.addProperty("drifted", value.drifted());
        out.addProperty("world", value.world());
        out.addProperty("type", value.type().name().toLowerCase());
        out.addProperty("ownership", value.ownership().name().toLowerCase());
        JsonArray vertices = new JsonArray();
        value.vertices().forEach(vertex -> {
            JsonObject point = new JsonObject(); point.addProperty("x", vertex.x()); point.addProperty("z", vertex.z());
            vertices.add(point);
        });
        out.add("vertices", vertices);
        if (value.verticalBounds().minimumY() == null) out.add("minimumY", com.google.gson.JsonNull.INSTANCE);
        else out.addProperty("minimumY", value.verticalBounds().minimumY());
        if (value.verticalBounds().maximumY() == null) out.add("maximumY", com.google.gson.JsonNull.INSTANCE);
        else out.addProperty("maximumY", value.verticalBounds().maximumY());
        out.addProperty("fullHeight", value.fullHeight());
        out.addProperty("priority", value.priority());
        if (value.parentId() == null) out.add("parentId", com.google.gson.JsonNull.INSTANCE);
        else out.addProperty("parentId", value.parentId());
        out.add("owners", strings(value.domain().owners()));
        out.add("members", strings(value.domain().members()));
        out.add("groups", strings(value.domain().groups()));
        JsonObject flags = new JsonObject();
        value.flags().entrySet().forEach(entry -> {
            JsonObject flag = new JsonObject();
            flag.addProperty("type", entry.getValue().type());
            flag.addProperty("value", entry.getValue().value());
            flags.add(entry.getKey(), flag);
        });
        out.add("flags", flags);
        out.add("policy", policy(value.policy()));
        out.addProperty("revision", value.revision());
        return out;
    }

    static JsonObject policy(com.apeyron.theatron.api.region.RegionPolicy value) {
        JsonObject out = new JsonObject();
        value.states().forEach((rule, state) -> out.addProperty(camelCase(rule.name()), state.name().toLowerCase()));
        out.addProperty("gameMode", value.gameMode().name().toLowerCase());
        out.addProperty("weather", value.weather().name().toLowerCase());
        JsonObject denySpawn = new JsonObject();
        denySpawn.addProperty("mode", value.denySpawn().inherits() ? "inherit" : "custom");
        if (!value.denySpawn().inherits()) denySpawn.add("entities", strings(value.denySpawn().entities()));
        out.add("denySpawn", denySpawn);
        out.add("periodicHealth", periodic(value.periodicHealth()));
        out.add("periodicHunger", periodic(value.periodicHunger()));
        value.messages().forEach((rule, message) -> {
            JsonObject encoded = new JsonObject();
            encoded.addProperty("mode", message.mode().name().toLowerCase());
            if (message.mode() == com.apeyron.theatron.api.region.RegionPolicy.MessageMode.CUSTOM) {
                encoded.addProperty("text", message.text());
            }
            out.add(camelCase(rule.name()), encoded);
        });
        return out;
    }

    private static JsonObject periodic(com.apeyron.theatron.api.region.RegionPolicy.PeriodicEffect value) {
        JsonObject out = new JsonObject();
        out.addProperty("mode", value.mode().name().toLowerCase());
        if (value.mode() != com.apeyron.theatron.api.region.RegionPolicy.PeriodicMode.INHERIT
            && value.mode() != com.apeyron.theatron.api.region.RegionPolicy.PeriodicMode.DISABLED) {
            out.addProperty("amount", value.amount());
            out.addProperty("intervalSeconds", value.intervalSeconds());
            out.addProperty("threshold", value.threshold());
        }
        return out;
    }

    private static String camelCase(String constant) {
        StringBuilder result = new StringBuilder();
        boolean upper = false;
        for (char character : constant.toLowerCase(java.util.Locale.ROOT).toCharArray()) {
            if (character == '_') { upper = true; continue; }
            result.append(upper ? Character.toUpperCase(character) : character);
            upper = false;
        }
        return result.toString();
    }

    private static JsonArray strings(java.util.List<String> values) {
        JsonArray out = new JsonArray();
        values.forEach(out::add);
        return out;
    }

    static String refusal(RegionProvider.CatalogSnapshot snapshot) {
        if (snapshot.regions().size() > MAX_REGIONS) return "Region catalog exceeds 512 Regions";
        if (snapshot.warnings().size() > 32 || snapshot.warnings().stream().anyMatch(value -> tooLong(value, 500))) {
            return "Region catalog exceeds warning bounds";
        }
        int vertices = 0;
        for (RegionProvider.ObservedRegion region : snapshot.regions()) {
            if (tooLong(region.providerId(), 128) || tooLong(region.world(), 120)
                || tooLong(region.authoredKey(), 129) || tooLong(region.parentId(), 128)
                || tooLong(region.revision(), 128)) {
                return "Region catalog exceeds identity field bounds";
            }
            if (region.vertices().size() > 64) return "Region " + region.providerId() + " exceeds 64 vertices";
            vertices += region.vertices().size();
            if (vertices > MAX_VERTICES) return "Region catalog exceeds 8192 total vertices";
            if (region.domain().owners().size() > 128 || region.domain().members().size() > 128
                || region.domain().groups().size() > 128 || region.flags().size() > 128) {
                return "Region " + region.providerId() + " exceeds catalog collection bounds";
            }
            if (region.domain().owners().stream().anyMatch(value -> tooLong(value, 128))
                || region.domain().members().stream().anyMatch(value -> tooLong(value, 128))
                || region.domain().groups().stream().anyMatch(value -> tooLong(value, 128))) {
                return "Region " + region.providerId() + " exceeds domain field bounds";
            }
            if (region.flags().entrySet().stream().anyMatch(entry -> tooLong(entry.getKey(), 128)
                || tooLong(entry.getValue().type(), 64) || tooLong(entry.getValue().value(), 500))) {
                return "Region " + region.providerId() + " exceeds flag field bounds";
            }
        }
        return null;
    }

    private static boolean tooLong(String value, int maximum) {
        return value != null && value.length() > maximum;
    }

    private void unavailable(String requestId, String world, String reason) {
        JsonObject payload = new JsonObject();
        payload.addProperty("requestId", requestId);
        payload.addProperty("world", world);
        payload.addProperty("reason", reason);
        context.send("region.catalog.unavailable", payload);
    }

    private static String truncate(String value, int length) {
        if (value == null) return "";
        return value.length() <= length ? value : value.substring(0, length);
    }

    private static String text(JsonObject source, String key) {
        return source.has(key) && source.get(key).isJsonPrimitive() ? source.get(key).getAsString() : null;
    }

}
