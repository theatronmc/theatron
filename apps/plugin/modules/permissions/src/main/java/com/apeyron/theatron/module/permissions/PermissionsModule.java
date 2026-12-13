package com.apeyron.theatron.module.permissions;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.api.permission.PermissionProvider;
import com.apeyron.theatron.api.permission.PermissionProviderStatus;
import com.apeyron.theatron.api.permission.PermissionProviderUserPage;
import com.apeyron.theatron.api.permission.PermissionPlayerAction;
import com.apeyron.theatron.api.permission.PermissionPlayerActionResult;
import com.apeyron.theatron.api.permission.PermissionRoleResolver;
import com.apeyron.theatron.api.provider.ProviderCapabilities;
import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import net.luckperms.api.LuckPerms;
import org.bukkit.Bukkit;
import org.bukkit.plugin.Plugin;
import org.bukkit.entity.Player;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.UUID;

/** Lifecycle and compatibility boundary for the LuckPerms-backed permission capability. */
public final class PermissionsModule implements TheatronModule {
    private static final long RETRY_TICKS = 100L;

    private ModuleContext context;
    private Registration retryRegistration;
    private Registration statusRequestRegistration;
    private Registration providerRegistration;
    private Registration roleResolverRegistration;
    private Registration snapshotRequestRegistration;
    private Registration snapshotNextRegistration;
    private Registration snapshotCompleteRegistration;
    private Registration catalogRequestRegistration;
    private Registration catalogPageRegistration;
    private Registration catalogCompleteRegistration;
    private Registration materializerRegistration;
    private PermissionProviderStatus status = LuckPermsCompatibility.classify(false, false, null, null, false);
    private LuckPermsPermissionProvider provider;
    private PermissionProvider runtimeProvider;
    private PermissionBindingStore bindings;
    private PermissionActionLedger actions;
    private final PermissionPresentationLifecycle presentations;
    private volatile CatalogTransfer catalogTransfer;
    private final java.util.List<Registration> actionRegistrations = new java.util.ArrayList<>();

    public PermissionsModule() {
        this(new PermissionPresentationLifecycle());
    }

    PermissionsModule(PermissionPresentationLifecycle presentations) {
        this.presentations = java.util.Objects.requireNonNull(presentations);
    }

    @Override
    public void onLoad(ModuleContext context) {
        this.context = context;
        this.actions = new PermissionActionLedger(new File(context.dataFolder(), "permission-action-results.json"));
        this.bindings = new PermissionBindingStore(new File(context.dataFolder(), "permission-bindings.json"));
    }

    @Override
    public void onEnable() {
        statusRequestRegistration = context.frames().on("permission.provider.status.request", ignored -> report());
        snapshotRequestRegistration = context.frames().on("permission.snapshot.request", this::snapshot);
        snapshotNextRegistration = context.frames().on("permission.snapshot.next", this::snapshotNext);
        snapshotCompleteRegistration = context.frames().on("permission.snapshot.complete", this::snapshotComplete);
        catalogRequestRegistration = context.frames().on("permission.catalog.request", this::catalog);
        catalogPageRegistration = context.frames().on("permission.catalog.page.request", this::catalogPage);
        catalogCompleteRegistration = context.frames().on("permission.catalog.complete", this::catalogComplete);
        registerAction("player.permission.assign", PermissionPlayerAction.Type.ASSIGN);
        registerAction("player.permission.remove", PermissionPlayerAction.Type.REMOVE);
        registerAction("player.permission.promote", PermissionPlayerAction.Type.PROMOTE);
        registerAction("player.permission.demote", PermissionPlayerAction.Type.DEMOTE);
        refresh();
        retryRegistration = context.mainThread().repeating(RETRY_TICKS, RETRY_TICKS, this::refresh);
        report();
        context.logger().info("Theatron module enabled: permissions");
    }

    void refresh() {
        ProbeResult probe = probe();
        status = probe.status();
        if (status.available() && providerRegistration == null) {
            provider = new LuckPermsPermissionProvider(probe.api(), status,
                new File(context.dataFolder(), "permission-user-snapshots"));
            PermissionRuntimeCache runtimeCache =
                new LuckPermsPermissionRuntimeCache(probe.api().getUserManager());
            runtimeProvider = new RuntimeCoherentPermissionProvider(provider, runtimeCache);
            providerRegistration = context.capabilities().provide(
                PermissionProvider.CAPABILITY, runtimeProvider);
            roleResolverRegistration = context.capabilities().provide(
                PermissionRoleResolver.CAPABILITY,
                new BoundPermissionRoleResolver(runtimeCache, bindings));
            materializerRegistration = context.runtimeMaterializers().register(materializerFor(runtimeProvider));
            presentations.attach(new PermissionPresentationRuntime(context, provider));
            presentations.publicationApplied();
            report();
        } else if (!status.available() && providerRegistration != null) {
            providerUnavailable();
        }
    }

    @Override
    public ProviderProbeResult probeProvider(String capability) {
        if (!ProviderCapabilities.LUCK_PERMS_API_V5.equals(capability)) {
            return ProviderProbeResult.failed(
                "Permissions does not consume provider capability " + capability + ".");
        }
        return probe().probe();
    }

    @Override
    public ProviderProbeResult probeProvider(String capability, Plugin selectedProvider) {
        if (!ProviderCapabilities.LUCK_PERMS_API_V5.equals(capability)) {
            return ProviderProbeResult.failed(
                "Permissions does not consume provider capability " + capability + ".");
        }
        return probe(selectedProvider).probe();
    }

    PermissionRuntimeMaterializer materializerFor(PermissionProvider current) {
        return new PermissionRuntimeMaterializer(current, bindings, fingerprint -> {
            sendStatus(fingerprint);
            presentations.publicationApplied();
        });
    }

    void presentationAfterPlayerAction(PermissionPlayerActionResult result, Player player) {
        if (result.ok() && player != null) presentations.playerActionApplied(player);
    }

    void providerUnavailable() {
        presentations.close();
        if (materializerRegistration != null) { materializerRegistration.close(); materializerRegistration = null; }
        if (roleResolverRegistration != null) { roleResolverRegistration.close(); roleResolverRegistration = null; }
        if (providerRegistration != null) { providerRegistration.close(); providerRegistration = null; }
        runtimeProvider = null;
        provider = null;
        report();
    }

    private ProbeResult probe() {
        return probe(null);
    }

    private ProbeResult probe(Plugin selectedProvider) {
        var registration = Bukkit.getServicesManager().getRegistration(LuckPerms.class);
        Plugin plugin = registration == null ? null : registration.getPlugin();
        if (plugin == null) {
            return new ProbeResult(null,
                LuckPermsCompatibility.classify(false, false, null, null, provisioned()),
                ProviderProbeResult.failed("LuckPerms service is not registered."));
        }
        if (selectedProvider != null && plugin != selectedProvider) {
            return new ProbeResult(null,
                LuckPermsCompatibility.classify(true, false, plugin.getPluginMeta().getVersion(), null, provisioned()),
                ProviderProbeResult.failed(
                    "The selected LuckPerms plugin is not the registered service implementation."));
        }
        String providerVersion = plugin.getPluginMeta().getVersion();
        if (!plugin.isEnabled()) {
            return new ProbeResult(null,
                LuckPermsCompatibility.classify(true, false, providerVersion, null, provisioned()),
                ProviderProbeResult.failed("The selected LuckPerms provider is disabled."));
        }
        try {
            LuckPerms api = registration.getProvider();
            if (api == null) {
                return new ProbeResult(null,
                    LuckPermsCompatibility.classify(true, false, providerVersion, null, provisioned()),
                    ProviderProbeResult.failed("LuckPerms service has no provider."));
            }
            ProviderProbeResult providerProbe = LuckPermsProviderProbe.probe(api);
            if (!providerProbe.usable()) {
                return new ProbeResult(null,
                    LuckPermsCompatibility.classify(true, false, providerVersion, null, provisioned()),
                    providerProbe);
            }
            String apiVersion = api.getPluginMetadata().getApiVersion();
            PermissionProviderStatus result = LuckPermsCompatibility.classify(
                true, true, providerVersion, apiVersion, provisioned());
            return new ProbeResult(
                result.available() ? api : null,
                result,
                result.available() ? ProviderProbeResult.passed()
                    : ProviderProbeResult.failed(result.reason()));
        } catch (RuntimeException | LinkageError failure) {
            context.logger().warning("LuckPerms compatibility probe failed: " + failure.getClass().getSimpleName());
            return new ProbeResult(null,
                LuckPermsCompatibility.classify(true, false, providerVersion, null, provisioned()),
                ProviderProbeResult.failed(failure.getClass().getSimpleName()
                    + (failure.getMessage() == null ? "" : ": " + failure.getMessage())));
        }
    }

    private boolean provisioned() {
        File ledger = new File(context.dataFolder().getParentFile().getParentFile(), "managed-providers.json");
        if (!ledger.isFile()) return false;
        try {
            JsonObject root = JsonParser.parseString(Files.readString(ledger.toPath(), StandardCharsets.UTF_8))
                .getAsJsonObject();
            return root.has("LuckPerms");
        } catch (Exception ignored) {
            return false;
        }
    }

    private void report() {
        sendStatus(null);
        LuckPermsPermissionProvider current = provider;
        if (current != null) context.async().execute(() -> {
            try { sendStatus(current.snapshot().fingerprint()); }
            catch (Exception failure) { context.logger().warning("Permission provider fingerprint failed: " + failure.getMessage()); }
        });
    }

    private void sendStatus(String fingerprint) {
        JsonObject payload = new JsonObject();
        payload.addProperty("state", status.state().name().toLowerCase(java.util.Locale.ROOT));
        add(payload, "providerVersion", status.providerVersion());
        add(payload, "apiVersion", status.apiVersion());
        payload.addProperty("requiredApiVersion", status.requiredApiVersion());
        add(payload, "reason", status.reason());
        if (fingerprint != null) payload.addProperty("fingerprint", fingerprint);
        if (bindings.deploymentId() != null) payload.addProperty("activeDeploymentId", bindings.deploymentId());
        context.send("permission.provider.status", payload);
    }

    private void snapshot(JsonObject request) {
        String jobId = string(request, "jobId");
        int pageSize = request.has("pageSize") ? request.get("pageSize").getAsInt() : 100;
        LuckPermsPermissionProvider current = provider;
        if (jobId == null || current == null || pageSize < 1 || pageSize > 200) {
            snapshotFailed(jobId, current == null ? "provider-unavailable" : "invalid-request");
            return;
        }
        context.async().execute(() -> {
            try {
                var structural = current.snapshot();
                JsonObject structure = new JsonObject();
                structure.addProperty("jobId", jobId);
                structure.addProperty("fingerprint", structural.fingerprint());
                structure.addProperty("totalUsers", current.userCount(jobId));
                structure.add("state", structural.state());
                context.send("permission.snapshot.structural", structure);
            } catch (Exception failure) {
                snapshotFailed(jobId, failure.getMessage() == null ? failure.getClass().getSimpleName() : failure.getMessage());
            }
        });
    }

    private void snapshotNext(JsonObject request) {
        String jobId = string(request, "jobId");
        String cursor = request.has("cursor") && !request.get("cursor").isJsonNull() ? string(request, "cursor") : null;
        int pageSize = request.has("pageSize") ? request.get("pageSize").getAsInt() : 100;
        LuckPermsPermissionProvider current = provider;
        if (jobId == null || current == null || pageSize < 1 || pageSize > 200) {
            snapshotFailed(jobId, current == null ? "provider-unavailable" : "invalid-request");
            return;
        }
        context.async().execute(() -> {
            try { sendUserPage(jobId, cursor, current.users(jobId, cursor, pageSize)); }
            catch (Exception failure) { snapshotFailed(jobId, failure.getMessage() == null ? failure.getClass().getSimpleName() : failure.getMessage()); }
        });
    }

    private void snapshotComplete(JsonObject request) {
        String jobId = string(request, "jobId");
        LuckPermsPermissionProvider current = provider;
        if (jobId == null || current == null) return;
        context.async().execute(() -> {
            try { current.closeUserSnapshot(jobId); }
            catch (Exception failure) { context.logger().warning("Permission snapshot cleanup failed: " + failure.getMessage()); }
        });
    }

    private void sendUserPage(String jobId, String cursor, PermissionProviderUserPage page) {
        JsonObject payload = new JsonObject();
        payload.addProperty("jobId", jobId);
        if (cursor == null) payload.add("cursor", com.google.gson.JsonNull.INSTANCE); else payload.addProperty("cursor", cursor);
        if (page.nextCursor() == null) payload.add("nextCursor", com.google.gson.JsonNull.INSTANCE); else payload.addProperty("nextCursor", page.nextCursor());
        payload.addProperty("totalUsers", page.total());
        payload.addProperty("complete", page.complete());
        payload.add("users", page.users());
        context.send("permission.snapshot.users", payload);
    }

    private void snapshotFailed(String jobId, String reason) {
        JsonObject payload = new JsonObject();
        if (jobId != null) payload.addProperty("jobId", jobId);
        payload.addProperty("reason", reason == null ? "snapshot-failed" : reason.substring(0, Math.min(reason.length(), 500)));
        context.send("permission.snapshot.failed", payload);
    }

    private static String string(JsonObject object, String key) {
        return object.has(key) && object.get(key).isJsonPrimitive() ? object.get(key).getAsString() : null;
    }

    private void registerAction(String frameType, PermissionPlayerAction.Type type) {
        actionRegistrations.add(context.frames().on(frameType, payload -> action(payload, type)));
    }

    private void catalog(JsonObject request) {
        String requestId = string(request, "requestId");
        if (requestId == null) return;
        context.mainThread().execute(() -> {
            java.util.List<PermissionCatalogSnapshot.RegisteredPermission> registered = new java.util.ArrayList<>();
            for (org.bukkit.permissions.Permission permission : Bukkit.getPluginManager().getPermissions()) {
                registered.add(new PermissionCatalogSnapshot.RegisteredPermission(
                    permission.getName(), permission.getDescription(),
                    permission.getDefault().name().toLowerCase(java.util.Locale.ROOT),
                    permission.getChildren()
                ));
            }
            context.async().execute(() -> {
                LuckPermsPermissionProvider current = provider;
                java.util.Collection<String> known = current == null
                    ? java.util.List.of()
                    : current.api().getPlatform().getKnownPermissions();
                PermissionCatalogSnapshot snapshot = PermissionCatalogSnapshot.build(registered, known);
                String syncId = UUID.randomUUID().toString();
                catalogTransfer = new CatalogTransfer(syncId, snapshot);
                JsonObject payload = new JsonObject();
                payload.addProperty("requestId", requestId);
                payload.addProperty("syncId", syncId);
                payload.addProperty("revision", snapshot.revision());
                payload.addProperty("totalItems", snapshot.size());
                payload.addProperty("nonExhaustive", true);
                context.send("permission.catalog.manifest", payload);
            });
        });
    }

    private void catalogPage(JsonObject request) {
        String syncId = string(request, "syncId");
        int pageIndex = request.has("pageIndex") ? request.get("pageIndex").getAsInt() : -1;
        int pageSize = request.has("pageSize") ? request.get("pageSize").getAsInt() : 100;
        CatalogTransfer transfer = catalogTransfer;
        if (transfer == null || !transfer.syncId().equals(syncId) || pageIndex < 0 || pageSize < 1 || pageSize > 100) return;
        context.async().execute(() -> {
            com.google.gson.JsonArray items = new com.google.gson.JsonArray();
            for (PermissionCatalogSnapshot.Item item : transfer.snapshot().page(pageIndex, pageSize)) {
                JsonObject value = new JsonObject();
                value.addProperty("node", item.node());
                value.addProperty("provenance", item.sources().getFirst());
                com.google.gson.JsonArray sources = new com.google.gson.JsonArray();
                item.sources().forEach(sources::add);
                value.add("sources", sources);
                if (item.description() != null) value.addProperty("description", item.description());
                if (item.defaultValue() != null) value.addProperty("default", item.defaultValue());
                items.add(value);
            }
            JsonObject payload = new JsonObject();
            payload.addProperty("syncId", syncId);
            payload.addProperty("revision", transfer.snapshot().revision());
            payload.addProperty("pageIndex", pageIndex);
            payload.add("items", items);
            context.send("permission.catalog.page", payload);
        });
    }

    private void catalogComplete(JsonObject request) {
        String syncId = string(request, "syncId");
        CatalogTransfer transfer = catalogTransfer;
        if (transfer != null && transfer.syncId().equals(syncId)) catalogTransfer = null;
    }

    private void action(JsonObject payload, PermissionPlayerAction.Type type) {
        String intentId = string(payload, "intentId");
        String uuidText = string(payload, "uuid");
        String authoredId = string(payload, type == PermissionPlayerAction.Type.ASSIGN || type == PermissionPlayerAction.Type.REMOVE ? "roleId" : "trackId");
        if (intentId == null || uuidText == null || authoredId == null) { actionResult(intentId, false, "invalid-request", null); return; }
        PermissionActionLedger.Claim claim = actions.claim(intentId);
        if (claim.completed() != null) { context.send("player.moderate.result", claim.completed()); return; }
        // A redelivery while the first frame is still executing is deliberately silent: the
        // original execution will publish the one durable result. Never mutate the provider twice.
        if (!claim.acquired()) return;
        UUID uuid;
        try { uuid = UUID.fromString(uuidText); } catch (IllegalArgumentException invalid) { actionResult(intentId, false, "invalid-player", null); return; }
        String providerKey = type == PermissionPlayerAction.Type.ASSIGN || type == PermissionPlayerAction.Type.REMOVE
            ? bindings.role(authoredId) : bindings.track(authoredId);
        if (providerKey == null) { actionResult(intentId, false, "missing-binding", null); return; }
        context.mainThread().execute(() -> {
            Player player = Bukkit.getPlayer(uuid);
            if (player == null || !player.isOnline()) { actionResult(intentId, false, "player-offline", null); return; }
            PermissionProvider current = runtimeProvider;
            if (current == null) { actionResult(intentId, false, "provider-unavailable", null); return; }
            context.async().execute(() -> {
                try {
                    PermissionPlayerActionResult result = current.act(new PermissionPlayerAction(uuid, type, providerKey));
                    actionResult(intentId, result);
                    if (result.ok()) context.mainThread().execute(() -> {
                        Player live = Bukkit.getPlayer(uuid);
                        presentationAfterPlayerAction(result, live);
                    });
                }
                catch (Exception failure) { actionResult(intentId, false, "provider-failure", null); }
            });
        });
    }

    private void actionResult(String intentId, PermissionPlayerActionResult result) {
        actionResult(intentId, result.ok(), result.status(), result);
    }

    private void actionResult(String intentId, boolean ok, String outcome, PermissionPlayerActionResult result) {
        if (intentId == null) return;
        JsonObject payload = new JsonObject(); payload.addProperty("intentId", intentId); payload.addProperty("ok", ok);
        payload.addProperty("outcome", outcome);
        if (!ok) payload.addProperty("error", outcome);
        if (result != null && result.from() != null) payload.addProperty("from", result.from());
        if (result != null && result.to() != null) payload.addProperty("to", result.to());
        try { actions.put(intentId, payload); } catch (Exception failure) { context.logger().warning("Could not persist permission action result: " + failure.getMessage()); }
        context.send("player.moderate.result", payload);
    }

    private static void add(JsonObject target, String key, String value) {
        if (value == null) target.add(key, com.google.gson.JsonNull.INSTANCE);
        else target.addProperty(key, value);
    }

    @Override
    public void onDisable() {
        presentations.close();
        if (retryRegistration != null) { retryRegistration.close(); retryRegistration = null; }
        if (statusRequestRegistration != null) { statusRequestRegistration.close(); statusRequestRegistration = null; }
        if (snapshotRequestRegistration != null) { snapshotRequestRegistration.close(); snapshotRequestRegistration = null; }
        if (snapshotNextRegistration != null) { snapshotNextRegistration.close(); snapshotNextRegistration = null; }
        if (snapshotCompleteRegistration != null) { snapshotCompleteRegistration.close(); snapshotCompleteRegistration = null; }
        if (catalogRequestRegistration != null) { catalogRequestRegistration.close(); catalogRequestRegistration = null; }
        if (catalogPageRegistration != null) { catalogPageRegistration.close(); catalogPageRegistration = null; }
        if (catalogCompleteRegistration != null) { catalogCompleteRegistration.close(); catalogCompleteRegistration = null; }
        catalogTransfer = null;
        actionRegistrations.forEach(Registration::close); actionRegistrations.clear();
        if (materializerRegistration != null) { materializerRegistration.close(); materializerRegistration = null; }
        if (roleResolverRegistration != null) { roleResolverRegistration.close(); roleResolverRegistration = null; }
        if (providerRegistration != null) { providerRegistration.close(); providerRegistration = null; }
        runtimeProvider = null;
        provider = null;
        context.logger().info("Theatron module disabled: permissions; LuckPerms and its data were retained");
    }

    private record ProbeResult(
        LuckPerms api,
        PermissionProviderStatus status,
        ProviderProbeResult probe
    ) {}
    private record CatalogTransfer(String syncId, PermissionCatalogSnapshot snapshot) {}
}
