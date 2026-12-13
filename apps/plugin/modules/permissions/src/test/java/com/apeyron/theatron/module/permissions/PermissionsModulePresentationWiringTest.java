package com.apeyron.theatron.module.permissions;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.CapabilityRegistry;
import com.apeyron.theatron.api.CommandRegistry;
import com.apeyron.theatron.api.FrameRegistry;
import com.apeyron.theatron.api.ListenerRegistry;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.MapBatchDelivery;
import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.ModuleRegistry;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.permission.PermissionProvider;
import com.apeyron.theatron.api.permission.PermissionProviderSnapshot;
import com.apeyron.theatron.api.permission.PermissionProviderStatus;
import com.apeyron.theatron.api.permission.PermissionProviderUserPage;
import com.apeyron.theatron.api.permission.PermissionPlayerAction;
import com.apeyron.theatron.api.permission.PermissionPlayerActionResult;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerRegistry;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.bukkit.configuration.ConfigurationSection;
import org.bukkit.configuration.file.YamlConfiguration;
import org.bukkit.entity.Player;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.io.File;
import java.util.List;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class PermissionsModulePresentationWiringTest {
    @TempDir Path temporaryDirectory;

    @BeforeEach void startServer() { MockBukkit.mock(); }
    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    void routesMaterializerPublicationSuccessfulActionsAndProviderLoss() throws Exception {
        PermissionPresentationLifecycle lifecycle = new PermissionPresentationLifecycle();
        FakeController controller = new FakeController();
        lifecycle.attach(controller);
        PermissionsModule module = new PermissionsModule(lifecycle);
        module.onLoad(new FakeContext(temporaryDirectory.toFile()));

        var provider = new FakeProvider(snapshot("before", state("old")));
        var prepared = module.materializerFor(provider).prepare(
            RuntimeMaterializationContext.local(), List.of(resource("before", "pro")));
        prepared.apply();
        prepared.publish();
        assertEquals(1, controller.refreshAlls);

        Player player = MockBukkit.getMock().addPlayer("Alex");
        module.presentationAfterPlayerAction(
            new PermissionPlayerActionResult(false, "failed", null, null), player);
        assertEquals(0, controller.playerRefreshes);
        module.presentationAfterPlayerAction(
            new PermissionPlayerActionResult(true, "success", null, "admin"), player);
        assertEquals(1, controller.playerRefreshes);

        module.providerUnavailable();
        assertEquals(1, controller.closes);

        FakeController replacement = new FakeController();
        lifecycle.attach(replacement);
        module.onDisable();
        assertEquals(1, replacement.closes);
    }

    private static RuntimeResourceView resource(String fingerprint, String roleKey) {
        JsonObject body = state(roleKey);
        body.addProperty("expectedProviderFingerprint", fingerprint);
        return new RuntimeResourceView("server-permissions", PermissionRuntimeMaterializer.RESOURCE_KIND, 1,
            body, List.of(), List.of());
    }

    private static JsonObject state(String roleKey) {
        JsonObject body = new JsonObject();
        JsonObject role = new JsonObject();
        role.addProperty("id", "role-" + roleKey);
        role.addProperty("providerKey", roleKey);
        role.addProperty("displayName", roleKey);
        for (String property : List.of("parents", "permissions", "prefixes", "suffixes", "metadata", "unsupportedNodes")) {
            role.add(property, new JsonArray());
        }
        JsonArray roles = new JsonArray();
        roles.add(role);
        body.add("roles", roles);
        body.add("tracks", new JsonArray());
        body.addProperty("defaultRoleId", "role-" + roleKey);
        return body;
    }

    private static PermissionProviderSnapshot snapshot(String fingerprint, JsonObject state) {
        return new PermissionProviderSnapshot(fingerprint, state);
    }

    private static final class FakeProvider implements PermissionProvider {
        private PermissionProviderSnapshot snapshot;
        private FakeProvider(PermissionProviderSnapshot snapshot) { this.snapshot = snapshot; }
        @Override public PermissionProviderStatus status() { return null; }
        @Override public PermissionProviderSnapshot snapshot() { return snapshot; }
        @Override public void apply(JsonObject desired) {
            snapshot = PermissionsModulePresentationWiringTest.snapshot("after", desired);
        }
        @Override public void restore(PermissionProviderSnapshot before) { snapshot = before; }
        @Override public PermissionProviderUserPage users(String snapshotId, String cursor, int limit) {
            return new PermissionProviderUserPage(new JsonArray(), null, 0, true);
        }
        @Override public PermissionPlayerActionResult act(PermissionPlayerAction action) {
            return new PermissionPlayerActionResult(true, "success", null, action.providerKey());
        }
    }

    private static final class FakeController implements PermissionPresentationController {
        private int refreshAlls;
        private int playerRefreshes;
        private int closes;
        @Override public void refreshAll() { refreshAlls += 1; }
        @Override public void refresh(Player player) { playerRefreshes += 1; }
        @Override public void close() { closes += 1; }
    }

    private record FakeContext(File dataFolder) implements ModuleContext {
        @Override public String moduleId() { return "permissions"; }
        @Override public Logger logger() { return Logger.getAnonymousLogger(); }
        @Override public ConfigurationSection config() { return new YamlConfiguration(); }
        @Override public MainThread mainThread() { return null; }
        @Override public AsyncExecutor async() { return Runnable::run; }
        @Override public ListenerRegistry listeners() { return null; }
        @Override public CommandRegistry commands() { return null; }
        @Override public CapabilityRegistry capabilities() { return null; }
        @Override public RuntimeMaterializerRegistry runtimeMaterializers() { return null; }
        @Override public FrameRegistry frames() { return null; }
        @Override public ModuleRegistry modules() { return null; }
        @Override public void send(String frame) {}
        @Override public boolean sendMapBatch(String key, List<String> frames, MapBatchDelivery delivery) {
            return false;
        }
    }
}
