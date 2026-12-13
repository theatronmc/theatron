package com.apeyron.theatron.plugin.link;

import com.apeyron.theatron.api.provider.ProviderCapabilities;
import com.apeyron.theatron.api.provider.ProviderRequirement;
import com.apeyron.theatron.plugin.BuildIdentity;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.JsonSyntaxException;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Frame encoding and decoding.
 *
 * <p><b>Gson is not shaded and not bundled.</b> {@code paper-api} declares
 * {@code com.google.code.gson:gson} at compile scope, so the server provides it at
 * runtime and this jar stays dependency-free. Shading a JSON library into a plugin jar
 * costs hundreds of kilobytes and risks colliding with whatever the plugin next to us
 * shaded — a class of bug that surfaces as another plugin breaking, which is the worst
 * possible first impression.
 *
 * <p><b>Outbound frames are built field by field rather than reflected off a record.</b>
 * Gson's reflective serializer would silently rename a field when someone refactors, and
 * the failure would land on the engine as a validation error three layers from its cause.
 * The wire format is a contract; it is written out explicitly.
 */
public final class Frames {

    private Frames() {}

    private static final Gson GSON = new Gson();

    /** A decoded envelope. {@code payload} stays raw so a caller reads only what it needs. */
    public record Frame(int v, String id, String type, String ts, JsonObject payload) {}

    // ---- outbound --------------------------------------------------------

    public static String hello(
        String pluginVersion,
        String minecraftVersion,
        String serverBrand,
        int onlinePlayers
    ) {
        return hello(pluginVersion, minecraftVersion, serverBrand, onlinePlayers, null, false);
    }

    public record ModuleHealth(
        String planHash, int desired, java.util.Set<String> loaded,
        java.util.Map<String, String> failed, java.util.Map<String, String> quarantined,
        List<ProviderHealth> providers,
        java.util.Map<String, JsonObject> moduleReports
    ) {
        /** Keys of {@code moduleHealth} the kernel owns; a module report never replaces one. */
        public static final java.util.Set<String> KERNEL_FIELDS =
            java.util.Set.of("planHash", "desired", "loaded", "failed", "quarantined", "providers");

        public ModuleHealth(
            String planHash, int desired, java.util.Set<String> loaded,
            java.util.Map<String, String> failed, java.util.Map<String, String> quarantined
        ) {
            this(planHash, desired, loaded, failed, quarantined, List.of());
        }

        public ModuleHealth(
            String planHash, int desired, java.util.Set<String> loaded,
            java.util.Map<String, String> failed, java.util.Map<String, String> quarantined,
            List<ProviderHealth> providers
        ) {
            this(planHash, desired, loaded, failed, quarantined, providers, java.util.Map.of());
        }

        public ModuleHealth {
            moduleReports = moduleReports == null ? java.util.Map.of() : java.util.Map.copyOf(moduleReports);
            providers = providers == null ? List.of() : List.copyOf(providers);
            if (providers.size() > 32) throw new IllegalArgumentException("provider health exceeds 32 entries");
        }
    }

    /** Volatile provider observation. It is never part of the certified module-plan hash. */
    public record ProviderHealth(
        String capability,
        String state,
        String selectedPlugin,
        String reportedVersion,
        String fingerprint,
        String probedAt,
        String recommendedPlugin,
        String recommendedVersion,
        String reason,
        List<String> affectedModules
    ) {
        public ProviderHealth(
            String capability,
            String state,
            String selectedPlugin,
            String reportedVersion,
            String fingerprint,
            String probedAt,
            String recommendedPlugin,
            String recommendedVersion,
            String reason
        ) {
            this(capability, state, selectedPlugin, reportedVersion, fingerprint, probedAt,
                recommendedPlugin, recommendedVersion, reason, List.of());
        }

        public ProviderHealth {
            affectedModules = affectedModules == null ? List.of() : affectedModules.stream()
                .distinct().sorted().toList();
            if (affectedModules.size() > 32) {
                throw new IllegalArgumentException("provider affected modules exceed 32 entries");
            }
            affectedModules.forEach(module -> requiredBounded(module, 128, "affected module"));
            if (!ProviderCapabilities.ALL.contains(capability)) {
                throw new IllegalArgumentException("unknown provider capability");
            }
            if (!java.util.Set.of("certified", "unverified", "incompatible", "missing").contains(state)) {
                throw new IllegalArgumentException("unknown provider state");
            }
            bounded(selectedPlugin, 128, "selected plugin");
            bounded(reportedVersion, 64, "reported version");
            if (fingerprint != null && !fingerprint.matches("[a-f0-9]{12}")) {
                throw new IllegalArgumentException("provider fingerprint must be abbreviated");
            }
            try {
                Instant.parse(probedAt);
            } catch (RuntimeException invalidTimestamp) {
                throw new IllegalArgumentException("provider probe timestamp is invalid", invalidTimestamp);
            }
            requiredBounded(recommendedPlugin, 128, "recommended plugin");
            requiredBounded(recommendedVersion, 64, "recommended version");
            if (reason != null) {
                requiredBounded(reason, 500, "provider reason");
                if (reason.matches("(?is).*\\b[a-f0-9]{64}\\b.*")
                    || reason.matches("(?is).*\\bprovider/[A-Za-z0-9._~!$&'()*+,;=:@%/\\-]+.*")) {
                    throw new IllegalArgumentException("provider reason contains private artifact evidence");
                }
            }
        }

        private static void bounded(String value, int maximum, String field) {
            if (value != null) requiredBounded(value, maximum, field);
        }

        private static void requiredBounded(String value, int maximum, String field) {
            if (value == null || value.isBlank() || value.length() > maximum) {
                throw new IllegalArgumentException(field + " is missing or too long");
            }
        }
    }

    public static String hello(
        String pluginVersion, String minecraftVersion, String serverBrand, int onlinePlayers,
        ModuleHealth moduleHealth
    ) {
        return hello(pluginVersion, minecraftVersion, serverBrand, onlinePlayers, moduleHealth, false);
    }

    public static String hello(
        String pluginVersion, String minecraftVersion, String serverBrand, int onlinePlayers,
        ModuleHealth moduleHealth, boolean localDevelopment
    ) {
        JsonObject payload = new JsonObject();
        payload.addProperty("pluginVersion", pluginVersion);
        if (BuildIdentity.target() != null) payload.addProperty("pluginTarget", BuildIdentity.target());
        payload.addProperty("extensionRuntimeAbi", com.apeyron.theatron.extensions.sdk.runtime.RuntimeExtensionKt.EXTENSION_RUNTIME_ABI);
        payload.addProperty("minecraftVersion", minecraftVersion);
        payload.addProperty("serverBrand", serverBrand);
        payload.addProperty("onlinePlayers", onlinePlayers);
        JsonArray capabilities = new JsonArray();
        capabilities.add(GatewayContract.PROTECTED_RUNTIME_CAPABILITY);
        capabilities.add(GatewayContract.EXTENSION_GRAPH_RUNTIME_CAPABILITY);
        capabilities.add(GatewayContract.MAP_VIEWPORT_CAPABILITY);
        capabilities.add(GatewayContract.REGION_CATALOG_CAPABILITY);
        capabilities.add(GatewayContract.SERVER_FILE_CHANGES_CAPABILITY);
        if (localDevelopment) capabilities.add(GatewayContract.LOCAL_DEVELOPMENT_CAPABILITY);
        payload.add("runtimeCapabilities", capabilities);
        addModuleHealth(payload, moduleHealth);
        return envelope(GatewayContract.HELLO, payload);
    }

    public static String heartbeat(int onlinePlayers, double tps, long heapUsedMb, long heapMaxMb) {
        return heartbeat(onlinePlayers, tps, heapUsedMb, heapMaxMb, null);
    }

    public static String heartbeat(
        int onlinePlayers, double tps, long heapUsedMb, long heapMaxMb, ModuleHealth moduleHealth
    ) {
        JsonObject payload = new JsonObject();
        payload.addProperty("onlinePlayers", onlinePlayers);
        // Only sent when the server has actually produced a reading. A fabricated 20.0
        // during the first seconds after boot would be a lie in a diagnostic field, and
        // diagnostics that lie are worse than diagnostics that are absent.
        if (tps > 0) payload.addProperty("tps", round2(tps));
        if (heapMaxMb > 0 && heapUsedMb >= 0 && heapUsedMb <= heapMaxMb) {
            payload.addProperty("heapUsedMb", heapUsedMb);
            payload.addProperty("heapMaxMb", heapMaxMb);
        }
        addModuleHealth(payload, moduleHealth);
        return envelope(GatewayContract.HEARTBEAT, payload);
    }

    private static void addModuleHealth(JsonObject payload, ModuleHealth moduleHealth) {
        if (moduleHealth == null) return;
        JsonObject health = new JsonObject();
        if (moduleHealth.planHash() != null) health.addProperty("planHash", moduleHealth.planHash());
        health.addProperty("desired", moduleHealth.desired());
        health.add("loaded", GSON.toJsonTree(new java.util.TreeSet<>(moduleHealth.loaded())));
        health.add("failed", GSON.toJsonTree(moduleHealth.failed()));
        health.add("quarantined", GSON.toJsonTree(moduleHealth.quarantined()));
        if (!moduleHealth.providers().isEmpty()) {
            health.add("providers", GSON.toJsonTree(moduleHealth.providers().stream()
                .sorted(java.util.Comparator.comparing(ProviderHealth::capability))
                .toList()));
        }
        // A loaded module's own bounded report, under its id (e.g. `bedrock`, ADR-0147).
        new java.util.TreeMap<>(moduleHealth.moduleReports()).forEach((moduleId, report) -> {
            if (!ModuleHealth.KERNEL_FIELDS.contains(moduleId)) health.add(moduleId, report.deepCopy());
        });
        payload.add("moduleHealth", health);
    }


    /**
     * plugin → engine: the outcome of one moderation intent (sprint 13, ADR-0033), settling its
     * audit-ledger row. {@code error} is omitted rather than sent null when the action succeeded.
     */
    public static String deploymentStaged(String deliveryId, String runtimeSnapshotContentHash) {
        return deploymentAck(GatewayContract.DEPLOYMENT_STAGED, deliveryId, runtimeSnapshotContentHash, null, null);
    }

    public static String deploymentDeferred(String deliveryId, String runtimeSnapshotContentHash) {
        return deploymentAck("deployment.deferred", deliveryId, runtimeSnapshotContentHash, null, null);
    }

    public static String deploymentApplied(String deliveryId, String runtimeSnapshotContentHash) {
        return deploymentAck(GatewayContract.DEPLOYMENT_APPLIED, deliveryId, runtimeSnapshotContentHash, null, null);
    }

    public static String deploymentFailed(
        String deliveryId,
        String runtimeSnapshotContentHash,
        String reasonCode,
        String message
    ) {
        return deploymentAck(
            GatewayContract.DEPLOYMENT_FAILED,
            deliveryId,
            runtimeSnapshotContentHash,
            reasonCode,
            message);
    }

    private static String deploymentAck(
        String type,
        String deliveryId,
        String runtimeSnapshotContentHash,
        String reasonCode,
        String message
    ) {
        JsonObject payload = new JsonObject();
        payload.addProperty("deliveryId", deliveryId);
        payload.addProperty("runtimeSnapshotContentHash", runtimeSnapshotContentHash);
        if (reasonCode != null) payload.addProperty("reasonCode", reasonCode);
        if (message != null) payload.addProperty("message", message);
        return envelope(type, payload);
    }

    private static String envelope(String type, JsonObject payload) {
        JsonObject frame = new JsonObject();
        frame.addProperty("v", GatewayContract.PROTOCOL_VERSION);
        frame.addProperty("id", UUID.randomUUID().toString());
        frame.addProperty("type", type);
        frame.addProperty("ts", Instant.now().toString());
        frame.add("payload", payload);
        return GSON.toJson(frame);
    }

    // ---- inbound ---------------------------------------------------------

    /**
     * Parse an envelope, or throw.
     *
     * <p>Every field is checked rather than defaulted. A frame is the engine's whole API
     * surface here, and a frame that silently becomes {@code type=null} produces a
     * mystery two hundred lines away instead of an error where the mistake is.
     */
    public static Frame parse(String raw) throws MalformedFrameException {
        try {
            var parsed = JsonParser.parseString(raw);
            if (!parsed.isJsonObject()) throw new MalformedFrameException("frame is not an object");
            JsonObject obj = parsed.getAsJsonObject();

            int v = requirePrimitive(obj, "v").getAsInt();
            String id = requirePrimitive(obj, "id").getAsString();
            String type = requirePrimitive(obj, "type").getAsString();
            String ts = requirePrimitive(obj, "ts").getAsString();
            JsonObject payload = obj.has("payload") && obj.get("payload").isJsonObject()
                ? obj.getAsJsonObject("payload")
                : new JsonObject();

            return new Frame(v, id, type, ts, payload);
        } catch (JsonSyntaxException | IllegalStateException | NumberFormatException e) {
            throw new MalformedFrameException(e.getMessage());
        }
    }

    private static com.google.gson.JsonPrimitive requirePrimitive(JsonObject obj, String field)
        throws MalformedFrameException {
        var element = obj.get(field);
        if (element == null || !element.isJsonPrimitive()) {
            throw new MalformedFrameException("missing or non-primitive field: " + field);
        }
        return element.getAsJsonPrimitive();
    }

    /** A string from a payload, or {@code fallback} — payload fields are advisory. */
    public static String string(JsonObject payload, String field, String fallback) {
        var element = payload.get(field);
        return element != null && element.isJsonPrimitive() ? element.getAsString() : fallback;
    }

    /** An int from a payload, or {@code fallback}. */
    public static int integer(JsonObject payload, String field, int fallback) {
        var element = payload.get(field);
        try {
            return element != null && element.isJsonPrimitive() ? element.getAsInt() : fallback;
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    /** A boolean from a payload, or {@code fallback}. */
    public static boolean bool(JsonObject payload, String field, boolean fallback) {
        var element = payload.get(field);
        return element != null && element.isJsonPrimitive()
            ? element.getAsBoolean()
            : fallback;
    }

    /** A boolean that may be ABSENT — returns {@code null} so "not set" stays distinct from "false". */
    public static Boolean optionalBool(JsonObject payload, String field) {
        var element = payload.get(field);
        return element != null && element.isJsonPrimitive() ? element.getAsBoolean() : null;
    }

    // ---- plugin self-update (sprint 20, ADR-0039) ------------------------
    //
    // The additive `pluginUpdate` + `dependencies` fields the engine puts on link.ready and pushes
    // as `plugin.update`. Mirrors `LinkPluginUpdate` / `PluginDependency` in the TS contract — change
    // one side and you change the other (see the class note). Both are OPTIONAL: absent means "no
    // compatible build resolved", which the plugin treats as "no info" and stays silent about.

    /** The resolved newest build for this server. {@code jarUrl} is the PUBLIC mirror; {@code jarSha256} verifies it. */
    public record PluginUpdate(
            boolean available, String latestVersion, boolean mandatory,
            String jarUrl, String jarSha256, String changelog) {}

    /**
     * One dependency pin — an S3 {@code key} on the PRIVATE mirror (resolved to a presigned URL) + its
     * digest. A Bedrock Provider Set member Theatron may not convey carries {@code upstreamUrl}
     * instead (ADR-0147 §2): the bytes come from that HTTPS upstream and {@code key} only names the
     * artifact in the ownership ledger.
     */
    public record Dependency(
        String name, String version, String key, String sha256, boolean required,
        List<String> providesCapabilities, String upstreamUrl
    ) {
        public Dependency(String name, String version, String key, String sha256, boolean required) {
            this(name, version, key, sha256, required, List.of());
        }

        public Dependency(
            String name, String version, String key, String sha256, boolean required,
            List<String> providesCapabilities
        ) {
            this(name, version, key, sha256, required, providesCapabilities, null);
        }
    }

    /** One first-party module artifact, downloaded from the private mirror into Theatron/modules. */
    public record ModuleRelease(
        String id, String version, int api, String key, String sha256, long size, boolean required,
        List<ProviderRequirement> requiresProviders
    ) {
        public ModuleRelease(
            String id, String version, int api, String key, String sha256, long size, boolean required
        ) {
            this(id, version, api, key, sha256, size, required, List.of());
        }
    }

    /**
     * Exact desired module composition metadata; artifact arrays remain top-level for compatibility.
     * {@code document} is a private copy of a ready plan, for the sections the kernel hands to
     * modules unchanged (e.g. {@code bedrock}, ADR-0147); null for a conflict.
     */
    public record ModulePlan(String state, String hash, String message, int desiredModules, JsonObject document) {
        public ModulePlan(String state, String hash, String message, int desiredModules) {
            this(state, hash, message, desiredModules, null);
        }

        public boolean ready() { return "ready".equals(state); }

        /** The ready plan's Bedrock Provider Set section; null when Bedrock Support is off or unavailable. */
        public JsonObject bedrock() {
            return document != null && document.has("bedrock") ? document.getAsJsonObject("bedrock") : null;
        }
    }

    public static ModulePlan modulePlan(JsonObject payload) {
        var element = payload.get("modulePlan");
        if (element == null || !element.isJsonObject()) return null;
        JsonObject plan = element.getAsJsonObject();
        String state = string(plan, "state", null);
        if ("ready".equals(state)) {
            String hash = string(plan, "hash", null);
            if (hash == null || !hash.matches("[a-f0-9]{64}")) {
                throw new IllegalArgumentException("ready module plan has an invalid hash");
            }
            int desired = plan.has("modules") && plan.get("modules").isJsonArray()
                ? plan.getAsJsonArray("modules").size() : 0;
            var bedrock = plan.get("bedrock");
            if (bedrock != null && (!bedrock.isJsonObject()
                || string(bedrock.getAsJsonObject(), "setId", "").isBlank())) {
                throw new IllegalArgumentException("ready module plan has an invalid bedrock section");
            }
            return new ModulePlan(state, hash, null, desired, plan.deepCopy());
        }
        if ("conflict".equals(state)) {
            return new ModulePlan(state, null, string(plan, "message", "module plan conflict"), 0);
        }
        throw new IllegalArgumentException("unknown module plan state");
    }

    /** The {@code pluginUpdate} object from a link.ready / plugin.update payload, or {@code null} when absent. */
    public static PluginUpdate pluginUpdate(JsonObject payload) {
        var element = payload.get("pluginUpdate");
        if (element == null || !element.isJsonObject()) return null;
        JsonObject o = element.getAsJsonObject();
        return new PluginUpdate(
            bool(o, "available", false),
            string(o, "latestVersion", null),
            bool(o, "mandatory", false),
            string(o, "jarUrl", null),
            string(o, "jarSha256", null),
            has(o, "changelog") ? string(o, "changelog", null) : null);
    }

    /**
     * A Bedrock Provider Set member's key, by {@code BEDROCK_UPSTREAM_PROJECTS} (Sprint 194.2). The
     * kernel recognises Set members by this prefix inside a plan with a {@code bedrock} section: a
     * deliberate, documented exception to its product-freedom (ADR-0147 §4).
     */
    public static final java.util.regex.Pattern BEDROCK_SET_MEMBER_KEY =
        java.util.regex.Pattern.compile("^provider/(geyser|floodgate|viaversion|viabackwards)/");

    /** The {@code dependencies} array from a link.ready / plugin.update payload; an EMPTY list when absent. */
    public static List<Dependency> dependencies(JsonObject payload) {
        var element = payload.get("dependencies");
        if (element == null) return List.of();
        if (!element.isJsonArray()) {
            throw new IllegalArgumentException("dependencies must be an array when present");
        }
        List<Dependency> deps = new java.util.ArrayList<>();
        java.util.Set<String> names = new java.util.HashSet<>();
        var plan = payload.get("modulePlan");
        boolean bedrockPlan = plan != null && plan.isJsonObject() && plan.getAsJsonObject().has("bedrock");
        for (var el : element.getAsJsonArray()) {
            if (!el.isJsonObject()) {
                throw new IllegalArgumentException("each dependency manifest entry must be an object");
            }
            JsonObject o = el.getAsJsonObject();
            String name = string(o, "name", null);
            String version = string(o, "version", null);
            String key = string(o, "key", null);
            String sha = string(o, "sha256", null);
            String upstreamUrl = has(o, "upstreamUrl") ? string(o, "upstreamUrl", null) : null;
            List<String> capabilities = stringArray(o, "providesCapabilities");
            if (name == null || name.isBlank()
                || (has(o, "upstreamUrl") && (upstreamUrl == null || upstreamUrl.length() > 2048))
                || !names.add(name.toLowerCase(java.util.Locale.ROOT))
                || version == null || version.isBlank()
                || key == null || !key.startsWith("provider/") || key.contains("..")
                || sha == null || !sha.matches("[a-fA-F0-9]{64}")
                // Only a Bedrock Set member may be optional: its failure degrades Bedrock Support
                // instead of rolling back the batch. Every other pin is required, as before.
                || (!bool(o, "required", false)
                    && !(bedrockPlan && BEDROCK_SET_MEMBER_KEY.matcher(key).find()))
                || capabilities.stream().anyMatch(capability -> !ProviderCapabilities.ALL.contains(capability))) {
                throw new IllegalArgumentException("malformed or duplicate dependency manifest entry");
            }
            // The upstream host is checked where the bytes are fetched, so a refused host fails that
            // one dependency rather than the whole notice.
            deps.add(new Dependency(name, version, key, sha, bool(o, "required", false),
                canonicalStrings(capabilities), upstreamUrl));
        }
        return List.copyOf(deps);
    }

    /** The first-party {@code modules} array from a link.ready / plugin.update payload. */
    public static List<ModuleRelease> modules(JsonObject payload) {
        var element = payload.get("modules");
        if (element == null) return List.of();
        if (!element.isJsonArray()) {
            throw new IllegalArgumentException("modules must be an array when present");
        }
        List<ModuleRelease> modules = new java.util.ArrayList<>();
        java.util.Set<String> ids = new java.util.HashSet<>();
        for (var el : element.getAsJsonArray()) {
            if (!el.isJsonObject()) {
                throw new IllegalArgumentException("each module manifest entry must be an object");
            }
            JsonObject o = el.getAsJsonObject();
            String kind = string(o, "kind", null);
            String id = string(o, "id", null);
            String version = string(o, "version", null);
            String key = string(o, "key", null);
            String sha = string(o, "sha256", null);
            int api = integer(o, "api", 0);
            long size = has(o, "size") ? o.get("size").getAsLong() : 0;
            List<ProviderRequirement> providerRequirements = providerRequirements(o);
            if (!"module".equals(kind)
                || id == null || !id.matches("[a-z0-9][a-z0-9-]*")
                || version == null || version.isBlank() || !ids.add(id)
                || key == null || !key.startsWith("plugin-module/") || key.contains("..")
                || sha == null || !sha.matches("[a-fA-F0-9]{64}")
                || api < 1 || size < 1 || !bool(o, "required", false)) {
                // A malformed complete manifest must never be reinterpreted as a smaller desired
                // set: that could quarantine a healthy module because one wire entry was corrupt.
                throw new IllegalArgumentException("invalid required module manifest entry");
            }
            modules.add(new ModuleRelease(
                id,
                version,
                api,
                key,
                sha,
                size,
                true,
                providerRequirements));
        }
        return List.copyOf(modules);
    }

    private static List<ProviderRequirement> providerRequirements(JsonObject module) {
        var element = module.get("requiresProviders");
        if (element == null) return List.of();
        if (!element.isJsonArray()) throw new IllegalArgumentException("requiresProviders must be an array");
        List<ProviderRequirement> requirements = new java.util.ArrayList<>();
        java.util.Set<String> capabilities = new java.util.HashSet<>();
        for (var item : element.getAsJsonArray()) {
            if (!item.isJsonObject()) throw new IllegalArgumentException("invalid provider requirement");
            JsonObject requirement = item.getAsJsonObject();
            String capability = string(requirement, "capability", null);
            if (capability == null || !capabilities.add(capability)) {
                throw new IllegalArgumentException("invalid or duplicate provider capability requirement");
            }
            requirements.add(new ProviderRequirement(
                capability,
                stringArray(requirement, "candidates"),
                string(requirement, "recommended", null)));
        }
        requirements.sort(java.util.Comparator.comparing(ProviderRequirement::capability));
        return List.copyOf(requirements);
    }

    private static List<String> stringArray(JsonObject object, String field) {
        var element = object.get(field);
        if (element == null) return List.of();
        if (!element.isJsonArray()) throw new IllegalArgumentException(field + " must be an array");
        List<String> values = new java.util.ArrayList<>();
        for (var item : element.getAsJsonArray()) {
            if (!item.isJsonPrimitive() || !item.getAsJsonPrimitive().isString()) {
                throw new IllegalArgumentException(field + " must contain strings");
            }
            values.add(item.getAsString());
        }
        return values;
    }

    private static List<String> canonicalStrings(List<String> values) {
        if (new java.util.HashSet<>(values).size() != values.size()) {
            throw new IllegalArgumentException("duplicate provider capability");
        }
        return values.stream().sorted().toList();
    }

    // ---- sealed deployments (sprints 40-41) -----------------------------

    public record DeploymentAvailable(
        String deliveryId,
        String acquiredDeploymentId,
        String runtimeSnapshotContentHash,
        int protocolVersion,
        String runtimeEnvelopePath,
        long runtimeEnvelopeSizeBytes,
        List<DeploymentAssetRef> assetEnvelopeRefs,
        String requestedAt
    ) {}

    public record DeploymentAssetRef(
        String hash,
        String mediaType,
        long sizeBytes,
        String logicalPath,
        String envelopePath
    ) {}

    public static DeploymentAvailable deploymentAvailable(JsonObject payload) {
        if (!bool(payload, "available", false)) return null;
        List<DeploymentAssetRef> refs = new java.util.ArrayList<>();
        var element = payload.get("assetEnvelopeRefs");
        if (element == null || !element.isJsonArray()) return null;
        {
            for (var refElement : element.getAsJsonArray()) {
                if (!refElement.isJsonObject()) return null;
                JsonObject ref = refElement.getAsJsonObject();
                String hash = string(ref, "hash", null);
                String mediaType = string(ref, "mediaType", null);
                String envelopePath = string(ref, "envelopePath", null);
                long sizeBytes = longValue(ref, "sizeBytes", -1L);
                if (hash == null || mediaType == null || envelopePath == null || sizeBytes < 0) return null;
                refs.add(new DeploymentAssetRef(
                    hash,
                    mediaType,
                    sizeBytes,
                    has(ref, "logicalPath") ? string(ref, "logicalPath", null) : null,
                    envelopePath));
            }
        }
        if (refs.size() != integer(payload, "assetEnvelopeCount", refs.size())) return null;
        String deliveryId = string(payload, "deliveryId", null);
        String acquiredDeploymentId = string(payload, "acquiredDeploymentId", null);
        String runtimeHash = string(payload, "runtimeSnapshotContentHash", null);
        String runtimePath = string(payload, "runtimeEnvelopePath", null);
        long runtimeSizeBytes = longValue(payload, "runtimeEnvelopeSizeBytes", -1L);
        if (deliveryId == null || acquiredDeploymentId == null || runtimeHash == null || runtimePath == null) {
            return null;
        }
        if (runtimeSizeBytes < 0) return null;
        return new DeploymentAvailable(
            deliveryId,
            acquiredDeploymentId,
            runtimeHash,
            integer(payload, "protocolVersion", GatewayContract.PROTOCOL_VERSION),
            runtimePath,
            runtimeSizeBytes,
            List.copyOf(refs),
            string(payload, "requestedAt", null));
    }

    /** Whether a payload carries a non-null value for {@code field}. */
    public static boolean has(JsonObject payload, String field) {
        var element = payload.get(field);
        return element != null && !element.isJsonNull();
    }

    private static long longValue(JsonObject payload, String field, long fallback) {
        var element = payload.get(field);
        try {
            return element != null && element.isJsonPrimitive() ? element.getAsLong() : fallback;
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    public static final class MalformedFrameException extends Exception {
        public MalformedFrameException(String message) {
            super(message);
        }
    }

    private static double round2(double value) {
        return Math.round(value * 100.0) / 100.0;
    }
}
