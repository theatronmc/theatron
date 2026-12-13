package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.region.RuntimeRegion;
import com.apeyron.theatron.api.region.RuntimeRegionRuntime;
import com.apeyron.theatron.api.region.RegionProvider;
import com.apeyron.theatron.api.region.RegionPolicy;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerDescriptor;
import com.apeyron.theatron.api.runtime.RuntimeResourceKind;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

final class RegionMaterializer implements RuntimeMaterializer {
    static final String RESOURCE_KIND = "region";
    private static final List<RuntimeResourceKind> RESOURCES = List.of(
        new RuntimeResourceKind(RESOURCE_KIND, 2));

    private final RuntimeRegionRuntime runtime;
    private final RegionProvider provider;
    private static final Set<RegionPolicy.StateRule> PERMISSION_RULES = Set.of(
        RegionPolicy.StateRule.ENTRY, RegionPolicy.StateRule.EXIT,
        RegionPolicy.StateRule.ENDER_PEARL, RegionPolicy.StateRule.CHORUS_TELEPORT,
        RegionPolicy.StateRule.EXIT_VIA_TELEPORT, RegionPolicy.StateRule.BUILD,
        RegionPolicy.StateRule.BLOCK_BREAK, RegionPolicy.StateRule.BLOCK_PLACE,
        RegionPolicy.StateRule.USE, RegionPolicy.StateRule.INTERACT,
        RegionPolicy.StateRule.CHEST_ACCESS, RegionPolicy.StateRule.ITEM_DROP,
        RegionPolicy.StateRule.ITEM_PICKUP, RegionPolicy.StateRule.SLEEP,
        RegionPolicy.StateRule.RIDE, RegionPolicy.StateRule.VEHICLE_PLACE,
        RegionPolicy.StateRule.VEHICLE_DESTROY, RegionPolicy.StateRule.RESPAWN_ANCHORS,
        RegionPolicy.StateRule.PVP, RegionPolicy.StateRule.DAMAGE_ANIMALS,
        RegionPolicy.StateRule.POTION_SPLASH, RegionPolicy.StateRule.SEND_CHAT,
        RegionPolicy.StateRule.RECEIVE_CHAT);

    static Set<RegionPolicy.StateRule> permissionRules() {
        return PERMISSION_RULES;
    }

    RegionMaterializer(RuntimeRegionRuntime runtime, RegionProvider provider, MainThread mainThread) {
        this.runtime = runtime;
        this.provider = provider;
        java.util.Objects.requireNonNull(mainThread, "main thread lifecycle seam");
    }

    @Override
    public RuntimeMaterializerDescriptor descriptor() {
        return new RuntimeMaterializerDescriptor("regions", RESOURCES, List.of("regions"));
    }

    @Override public Set<String> referenceKinds() { return Set.of(RegionReferenceIdentities.KIND); }

    @Override public java.util.Map<com.apeyron.theatron.api.runtime.RuntimeResourceReference, String> resolveReferences(
        RuntimeMaterializationContext context, List<RuntimeResourceView> resources,
        Set<com.apeyron.theatron.api.runtime.RuntimeResourceReference> requested
    ) throws Exception {
        toRegions(resources);
        return RegionReferenceIdentities.resolve(resources, requested);
    }

    @Override
    public PreparedRuntimeMaterialization prepare(
        RuntimeMaterializationContext context,
        List<RuntimeResourceView> resources
    ) throws InvalidRuntimeResourceException {
        List<RuntimeRegion> desired = toRegions(resources);
        return new PreparedRuntimeMaterialization() {
            @Override public String id() { return "regions"; }
            @Override public void apply() {}
            @Override public void publish() {
                RegionProvider.ApplyResult result = provider.replace(deployment(desired));
                if (result.durability() == RegionProvider.Durability.FAILED) {
                    throw new IllegalStateException("Region provider refused the deployment");
                }
                runtime.replaceAll(desired);
            }
            @Override public void awaitDurability() {
                requireDurable(provider.awaitDurability());
            }
            @Override public void compensate(
                RuntimeMaterializationContext previousContext,
                List<RuntimeResourceView> previousResources
            ) throws Exception {
                provider.compensate();
                try { runtime.replaceAll(toRegions(previousResources)); }
                catch (InvalidRuntimeResourceException e) { throw new IllegalStateException(e.getMessage(), e); }
            }
            @Override public void awaitCompensationDurability() {
                requireDurable(provider.awaitCompensationDurability());
            }
        };
    }

    private static void requireDurable(RegionProvider.ApplyResult result) {
        if (result.durability() != RegionProvider.Durability.DURABLE) {
            throw new IllegalStateException("Region provider did not durably apply the deployment");
        }
    }

    private static RegionProvider.Deployment deployment(List<RuntimeRegion> regions) {
        return new RegionProvider.Deployment(regions.stream().map(region ->
            new RegionProvider.ManagedRegion(
                region.key(),
                region.world(),
                region.vertices().stream()
                    .map(vertex -> new RegionProvider.Vertex(vertex.x(), vertex.z()))
                    .toList(),
                region.yMin() == null && region.yMax() == null
                    ? RegionProvider.VerticalBounds.fullHeight()
                    : new RegionProvider.VerticalBounds(region.yMin(), region.yMax()),
                region.priority(),
                region.parentKey(),
                region.policy()))
            .toList());
    }

    private static List<RuntimeRegion> toRegions(List<RuntimeResourceView> resources)
        throws InvalidRuntimeResourceException {
        for (RuntimeResourceView resource : resources) {
            if (!RESOURCE_KIND.equals(resource.kind()) || resource.schemaVersion() != 2)
                throw new InvalidRuntimeResourceException("Le Regioni richiedono risorse polygon con schema versione 2.");
        }
        java.util.Map<String, String> authoredKeysByResourceKey = new java.util.LinkedHashMap<>();
        Set<String> authoredKeys = new HashSet<>();
        for (RuntimeResourceView resource : resources) {
            String key = authoredKey(resource);
            if (authoredKeysByResourceKey.putIfAbsent(resource.key(), key) != null || !authoredKeys.add(key))
                throw new InvalidRuntimeResourceException("La pubblicazione contiene identità Regione duplicate.");
        }
        List<RuntimeRegion> regions = new ArrayList<>();
        for (RuntimeResourceView resource : resources) {
            regions.add(toRegion(resource, authoredKeysByResourceKey));
        }
        return List.copyOf(regions);
    }

    private static String authoredKey(RuntimeResourceView resource) {
        JsonObject body = resource.body();
        return string(body, "key", resource.key());
    }

    private static RuntimeRegion toRegion(
        RuntimeResourceView resource,
        java.util.Map<String, String> authoredKeysByResourceKey
    ) throws InvalidRuntimeResourceException {
        JsonObject body = resource.body();
        String key = authoredKey(resource);
        String label = string(body, "label", key);
        if (!body.has("shape") || !body.get("shape").isJsonObject())
            throw RegionGeometry.invalidPolygon(label, "manca la geometria polygon");
        JsonObject shape = body.getAsJsonObject("shape");
        List<RuntimeRegion.Vertex> vertices = RegionGeometry.vertices(shape, label);
        RegionGeometry.requireFullHeight(shape, label);
        Integer yMin = null;
        Integer yMax = null;
        JsonObject flags = object(body, "flags", new JsonObject());
        RegionPolicy parsedPolicy = regionPolicy(flags, label);
        String parentResourceKey = nullableString(body, "parentResourceKey");
        String parentKey = parentResourceKey == null
            ? null : authoredKeysByResourceKey.get(parentResourceKey);
        if (parentResourceKey != null && parentKey == null) {
            throw new InvalidRuntimeResourceException(
                "La regione \"" + label + "\" indica una Regione padre non disponibile.");
        }
        RuntimeRegion region = new RuntimeRegion(
            resource.key(),
            key,
            nullableString(body, "world"),
            vertices,
            yMin,
            yMax,
            parentKey,
            integer(body, "priority", 0),
            modules(body),
            parsedPolicy);
        if (region.modules().stream().anyMatch(module -> "keep-chunks-loaded".equals(module.type()))
            && RegionRuntime.intersectingChunks(region.vertices()).size() > RegionRuntime.MAX_FORCED_CHUNKS) {
            throw new InvalidRuntimeResourceException("La regione \"" + label
                + "\" supera il limite di " + RegionRuntime.MAX_FORCED_CHUNKS + " chunk forzati.");
        }
        return region;
    }

    private static List<RuntimeRegion.RuntimeRegionModule> modules(JsonObject body)
        throws InvalidRuntimeResourceException {
        JsonElement raw = body.get("modules");
        if (raw != null && !raw.isJsonArray())
            throw new InvalidRuntimeResourceException("I moduli della Regione devono essere una lista.");
        JsonArray input = raw == null ? new JsonArray() : raw.getAsJsonArray();
        List<RuntimeRegion.RuntimeRegionModule> modules = new ArrayList<>();
        Set<String> ids = new HashSet<>();
        for (int index = 0; index < input.size(); index++) {
            JsonElement element = input.get(index);
            if (!element.isJsonObject())
                throw new InvalidRuntimeResourceException("Il modulo della Regione deve essere un oggetto.");
            JsonObject source = element.getAsJsonObject();
            String type = string(source, "type", null);
            String id = string(source, "id", null);
            if (type == null || id == null)
                throw new InvalidRuntimeResourceException("Ogni modulo della Regione richiede id e tipo espliciti.");
            if (source.has("config") && !source.get("config").isJsonObject())
                throw new InvalidRuntimeResourceException("La configurazione del modulo della Regione deve essere un oggetto.");
            if (!ids.add(id)) {
                throw new InvalidRuntimeResourceException(
                    "La regione contiene due moduli con id \"" + id + "\".");
            }
            modules.add(new RuntimeRegion.RuntimeRegionModule(id, type, object(source, "config", new JsonObject())));
        }
        return List.copyOf(modules);
    }

    private static RegionPolicy regionPolicy(JsonObject flags, String label)
        throws InvalidRuntimeResourceException {
        Set<String> knownFields = new HashSet<>(List.of(
            "gameMode", "weather", "denySpawn", "periodicHealth", "periodicHunger", "greeting"));
        for (RegionPolicy.StateRule rule : RegionPolicy.StateRule.values()) {
            knownFields.add(camelCase(rule.name()));
        }
        for (RegionPolicy.MessageRule rule : RegionPolicy.MessageRule.values()) {
            knownFields.add(camelCase(rule.name()));
        }
        for (String field : flags.keySet()) {
            if (!knownFields.contains(field)) throw invalidPolicy(label, field);
        }
        java.util.EnumMap<RegionPolicy.StateRule, RegionPolicy.State> states =
            new java.util.EnumMap<>(RegionPolicy.StateRule.class);
        java.util.EnumMap<RegionPolicy.StateRule, RegionPolicy.PermissionRule> permissions =
            new java.util.EnumMap<>(RegionPolicy.StateRule.class);
        for (RegionPolicy.StateRule rule : RegionPolicy.StateRule.values()) {
            String field = camelCase(rule.name());
            if (PERMISSION_RULES.contains(rule)) {
                RegionPolicy.PermissionRule permission = permission(flags.get(field), field, label);
                permissions.put(rule, permission);
                states.put(rule, switch (permission.mode()) {
                    case INHERIT -> RegionPolicy.State.INHERIT;
                    case NOBODY -> RegionPolicy.State.DENY;
                    case EVERYONE, ROLES -> RegionPolicy.State.ALLOW;
                });
            } else {
                states.put(rule, state(policyString(flags, field, "inherit", label), field, label));
            }
        }
        RegionPolicy.EntitySet denySpawn = entitySet(flags, label);
        RegionPolicy.PeriodicEffect health = periodic(flags, "periodicHealth", true, label);
        RegionPolicy.PeriodicEffect hunger = periodic(flags, "periodicHunger", false, label);
        java.util.EnumMap<RegionPolicy.MessageRule, RegionPolicy.Message> messages =
            new java.util.EnumMap<>(RegionPolicy.MessageRule.class);
        for (RegionPolicy.MessageRule rule : RegionPolicy.MessageRule.values()) {
            String field = camelCase(rule.name());
            messages.put(rule, message(flags.get(field), field, label));
        }
        return new RegionPolicy(states,
            policyEnum(RegionPolicy.GameMode.class, flags, "gameMode", label),
            policyEnum(RegionPolicy.Weather.class, flags, "weather", label),
            denySpawn, health, hunger, messages, permissions);
    }

    private static RegionPolicy.PermissionRule permission(
        JsonElement raw, String field, String label
    ) throws InvalidRuntimeResourceException {
        if (raw == null) return RegionPolicy.PermissionRule.inherited();
        if (raw.isJsonPrimitive() && raw.getAsJsonPrimitive().isString()) {
            RegionPolicy.State legacy = state(raw.getAsString(), field, label);
            return new RegionPolicy.PermissionRule(switch (legacy) {
                case INHERIT -> RegionPolicy.PermissionMode.INHERIT;
                case ALLOW -> RegionPolicy.PermissionMode.EVERYONE;
                case DENY -> RegionPolicy.PermissionMode.NOBODY;
            }, Set.of());
        }
        if (!raw.isJsonObject()) throw invalidPolicy(label, field);
        JsonObject source = raw.getAsJsonObject();
        String mode = policyString(source, "mode", null, label);
        if ("inherit".equals(mode)) return RegionPolicy.PermissionRule.inherited();
        if ("everyone".equals(mode)) {
            return new RegionPolicy.PermissionRule(RegionPolicy.PermissionMode.EVERYONE, Set.of());
        }
        if ("nobody".equals(mode)) {
            return new RegionPolicy.PermissionRule(RegionPolicy.PermissionMode.NOBODY, Set.of());
        }
        if (!"roles".equals(mode) || !source.has("roleIds") || !source.get("roleIds").isJsonArray()
            || source.getAsJsonArray("roleIds").isEmpty() || source.getAsJsonArray("roleIds").size() > 64) {
            throw invalidPolicy(label, field);
        }
        java.util.LinkedHashSet<String> roleIds = new java.util.LinkedHashSet<>();
        for (JsonElement roleId : source.getAsJsonArray("roleIds")) {
            if (!roleId.isJsonPrimitive() || !roleId.getAsJsonPrimitive().isString()
                || roleId.getAsString().isBlank()) throw invalidPolicy(label, field);
            roleIds.add(roleId.getAsString());
        }
        return new RegionPolicy.PermissionRule(RegionPolicy.PermissionMode.ROLES, roleIds);
    }

    private static RegionPolicy.State state(String value, String field, String label)
        throws InvalidRuntimeResourceException {
        return switch (value.toLowerCase(java.util.Locale.ROOT)) {
            case "inherit" -> RegionPolicy.State.INHERIT;
            case "allow", "on", "true" -> RegionPolicy.State.ALLOW;
            case "deny", "off", "false" -> RegionPolicy.State.DENY;
            default -> throw invalidPolicy(label, field);
        };
    }

    private static RegionPolicy.EntitySet entitySet(JsonObject flags, String label)
        throws InvalidRuntimeResourceException {
        JsonElement raw = flags.get("denySpawn");
        if (raw == null) return RegionPolicy.EntitySet.inherited();
        if (!raw.isJsonObject()) throw invalidPolicy(label, "denySpawn");
        JsonObject source = raw.getAsJsonObject();
        String mode = policyString(source, "mode", "inherit", label);
        if ("inherit".equals(mode)) return RegionPolicy.EntitySet.inherited();
        if (!"custom".equals(mode)) throw invalidPolicy(label, "denySpawn");
        JsonElement entitiesRaw = source.get("entities");
        if (entitiesRaw == null || !entitiesRaw.isJsonArray() || entitiesRaw.getAsJsonArray().size() > 128) {
            throw invalidPolicy(label, "denySpawn");
        }
        List<String> entities = new ArrayList<>();
        for (JsonElement entity : entitiesRaw.getAsJsonArray()) {
            if (!entity.isJsonPrimitive() || !entity.getAsJsonPrimitive().isString()
                || !entity.getAsString().matches("^minecraft:[a-z0-9_./-]+$")) {
                throw invalidPolicy(label, "denySpawn");
            }
            entities.add(entity.getAsString());
        }
        return RegionPolicy.EntitySet.custom(entities);
    }

    private static RegionPolicy.PeriodicEffect periodic(
        JsonObject flags, String key, boolean health, String label
    ) throws InvalidRuntimeResourceException {
        JsonElement raw = flags.get(key);
        if (raw == null) return RegionPolicy.PeriodicEffect.inherited();
        if (!raw.isJsonObject()) throw invalidPolicy(label, key);
        JsonObject source = raw.getAsJsonObject();
        RegionPolicy.PeriodicMode mode = policyEnum(RegionPolicy.PeriodicMode.class, source, "mode", label);
        if (mode == RegionPolicy.PeriodicMode.INHERIT) return RegionPolicy.PeriodicEffect.inherited();
        if (mode == RegionPolicy.PeriodicMode.DISABLED) return RegionPolicy.PeriodicEffect.disabled();
        double amount = number(source, "amount", 0);
        double rawInterval = number(source, "intervalSeconds", 0);
        double threshold = number(source, "threshold", -1);
        boolean rightFamily = health
            ? mode == RegionPolicy.PeriodicMode.HEAL || mode == RegionPolicy.PeriodicMode.DAMAGE
            : mode == RegionPolicy.PeriodicMode.FEED || mode == RegionPolicy.PeriodicMode.DRAIN;
        double maximum = health ? 10 : 20;
        boolean validUnits = health
            ? amount * 2 == Math.rint(amount * 2) && threshold * 2 == Math.rint(threshold * 2)
            : amount == Math.rint(amount) && amount <= 20 && threshold == Math.rint(threshold);
        if (!rightFamily || !Double.isFinite(amount) || !Double.isFinite(rawInterval)
            || !Double.isFinite(threshold) || !validUnits || amount <= 0 || rawInterval <= 0
            || rawInterval != Math.rint(rawInterval) || threshold < 0 || threshold > maximum) {
            throw new InvalidRuntimeResourceException("La regione \"" + label
                + "\" contiene un effetto periodico non valido.");
        }
        return new RegionPolicy.PeriodicEffect(mode, amount, (int) rawInterval, threshold);
    }

    private static RegionPolicy.Message message(JsonElement raw, String field, String label)
        throws InvalidRuntimeResourceException {
        if (raw == null || raw.isJsonNull()) return RegionPolicy.Message.inherited();
        if (raw.isJsonPrimitive() && raw.getAsJsonPrimitive().isString()) {
            String text = raw.getAsString();
            if (text.length() > 240) throw invalidPolicy(label, field);
            return text.isEmpty() ? RegionPolicy.Message.silent() : RegionPolicy.Message.custom(text);
        }
        if (!raw.isJsonObject()) throw invalidPolicy(label, field);
        JsonObject source = raw.getAsJsonObject();
        return switch (policyString(source, "mode", "inherit", label)) {
            case "inherit" -> RegionPolicy.Message.inherited();
            case "silent" -> RegionPolicy.Message.silent();
            case "custom" -> {
                String text = policyString(source, "text", null, label);
                if (text.length() > 240) throw invalidPolicy(label, field);
                yield RegionPolicy.Message.custom(text);
            }
            default -> throw invalidPolicy(label, field);
        };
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

    private static <E extends Enum<E>> E policyEnum(
        Class<E> type, JsonObject source, String field, String label
    ) throws InvalidRuntimeResourceException {
        String value = policyString(source, field, "inherit", label);
        try { return Enum.valueOf(type, value.toUpperCase(java.util.Locale.ROOT)); }
        catch (IllegalArgumentException failure) { throw invalidPolicy(label, field); }
    }

    private static String policyString(JsonObject source, String field, String fallback, String label)
        throws InvalidRuntimeResourceException {
        JsonElement value = source.get(field);
        if (value == null && fallback != null) return fallback;
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()
            || value.getAsString().isBlank()) throw invalidPolicy(label, field);
        return value.getAsString();
    }

    private static InvalidRuntimeResourceException invalidPolicy(String label, String field) {
        return new InvalidRuntimeResourceException(
            "La regione \"" + label + "\" contiene un valore non valido per " + field + ".");
    }

    private static JsonObject object(JsonObject source, String key, JsonObject fallback) {
        JsonElement value = source.get(key);
        return value != null && value.isJsonObject() ? value.getAsJsonObject() : fallback;
    }

    private static String string(JsonObject source, String key, String fallback) {
        JsonElement value = source.get(key);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()) return fallback;
        String raw = value.getAsString();
        return raw.isBlank() ? fallback : raw;
    }

    private static String nullableString(JsonObject source, String key) {
        JsonElement value = source.get(key);
        if (value == null || value.isJsonNull()) return null;
        if (!value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()) return null;
        String raw = value.getAsString();
        return raw.isBlank() ? null : raw;
    }

    private static Integer nullableInteger(JsonObject source, String key) {
        JsonElement value = source.get(key);
        if (value == null || value.isJsonNull()) return null;
        try {
            return value.getAsInt();
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static int integer(JsonObject source, String key, int fallback) {
        Integer value = nullableInteger(source, key);
        return value == null ? fallback : value;
    }

    private static double number(JsonObject source, String key, double fallback) {
        JsonElement value = source.get(key);
        if (value == null || value.isJsonNull()) return fallback;
        try { return value.getAsDouble(); }
        catch (RuntimeException failure) { return fallback; }
    }
}
