package com.apeyron.theatron.module.permissions;

import com.apeyron.theatron.api.permission.PermissionProvider;
import com.apeyron.theatron.api.permission.PermissionProviderSnapshot;
import com.apeyron.theatron.api.permission.PermissionProviderStatus;
import com.apeyron.theatron.api.permission.PermissionProviderUserPage;
import com.apeyron.theatron.api.permission.PermissionPlayerAction;
import com.apeyron.theatron.api.permission.PermissionPlayerActionResult;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class PermissionRuntimeMaterializerTest {
    @Test
    void emptyPermissionConfigurationIsAnUnusedFeatureAndDoesNotTouchProvider() throws Exception {
        FakeProvider provider = new FakeProvider(snapshot("before", state("old")));
        var prepared = new PermissionRuntimeMaterializer(provider).prepare(
            RuntimeMaterializationContext.local(), List.of());

        prepared.apply();
        prepared.publish();
        prepared.compensate(RuntimeMaterializationContext.local(), List.of());

        assertEquals(List.of(), provider.calls);
    }

    @Test
    void duplicatePermissionResourcesRemainInvalid() {
        FakeProvider provider = new FakeProvider(snapshot("before", state("old")));

        assertThrows(InvalidRuntimeResourceException.class, () ->
            new PermissionRuntimeMaterializer(provider).prepare(
                RuntimeMaterializationContext.local(),
                List.of(resource("before", "first"), resource("before", "second"))));
        assertEquals(List.of(), provider.calls);
    }

    @Test
    void prepareIsReadOnlyAndApplyPublishesExactManagedDesiredState() throws Exception {
        FakeProvider provider = new FakeProvider(snapshot("before", state("old")));
        var prepared = new PermissionRuntimeMaterializer(provider).prepare(
            RuntimeMaterializationContext.local(), List.of(resource("before", "pro")));

        assertEquals(List.of("snapshot"), provider.calls);
        prepared.apply();
        assertEquals(List.of("snapshot", "apply:pro", "snapshot"), provider.calls);
        prepared.publish();
        assertEquals(List.of("snapshot", "apply:pro", "snapshot"), provider.calls);
    }

    @Test
    void staleProviderFingerprintFailsBeforeMutation() {
        FakeProvider provider = new FakeProvider(snapshot("actual", state("old")));

        assertThrows(InvalidRuntimeResourceException.class, () ->
            new PermissionRuntimeMaterializer(provider).prepare(
                RuntimeMaterializationContext.local(), List.of(resource("expected", "pro"))));
        assertEquals(List.of("snapshot"), provider.calls);
    }

    @Test
    void compensationRestoresTheCapturedProviderBeforeImageIdempotently() throws Exception {
        PermissionProviderSnapshot before = snapshot("before", state("old"));
        FakeProvider provider = new FakeProvider(before);
        var prepared = new PermissionRuntimeMaterializer(provider).prepare(
            RuntimeMaterializationContext.local(), List.of(resource("before", "new")));

        prepared.apply();
        prepared.compensate(RuntimeMaterializationContext.local(), List.of());
        prepared.compensate(RuntimeMaterializationContext.local(), List.of());

        assertEquals(List.of("snapshot", "apply:new", "snapshot", "restore:old"), provider.calls);
    }

    @Test
    void partialApplyFailureStillRestoresTheBeforeImage() throws Exception {
        PermissionProviderSnapshot before = snapshot("before", state("old"));
        FakeProvider provider = new FakeProvider(before);
        provider.failApply = true;
        var prepared = new PermissionRuntimeMaterializer(provider).prepare(
            RuntimeMaterializationContext.local(), List.of(resource("before", "new")));

        assertThrows(IllegalStateException.class, prepared::apply);
        prepared.compensate(RuntimeMaterializationContext.local(), List.of());

        assertEquals(List.of("snapshot", "apply:new", "restore:old"), provider.calls);
    }

    @Test
    void restoringTheSameActiveDeploymentAcceptsItsDurablePostApplyFingerprintWithoutMutation() throws Exception {
        PermissionBindingStore bindings = new PermissionBindingStore();
        FakeProvider provider = new FakeProvider(snapshot("before", state("old")));
        RuntimeResourceView resource = resource("before", "new");
        var first = new PermissionRuntimeMaterializer(provider, bindings).prepare(
            RuntimeMaterializationContext.local(), List.of(resource));
        first.apply();
        first.publish();

        var restored = new PermissionRuntimeMaterializer(provider, bindings).prepare(
            RuntimeMaterializationContext.local(), List.of(resource));
        restored.apply();
        restored.publish();

        assertEquals(List.of("snapshot", "apply:new", "snapshot", "snapshot"), provider.calls);
    }

    @Test
    void restartBetweenApplyAndPublishUsesTheDurableAppliedMarker() throws Exception {
        PermissionBindingStore bindings = new PermissionBindingStore();
        FakeProvider provider = new FakeProvider(snapshot("before", state("old")));
        RuntimeResourceView resource = resource("before", "new");
        var interrupted = new PermissionRuntimeMaterializer(provider, bindings).prepare(
            RuntimeMaterializationContext.local(), List.of(resource));
        interrupted.apply();

        var resumed = new PermissionRuntimeMaterializer(provider, bindings).prepare(
            RuntimeMaterializationContext.local(), List.of(resource));
        resumed.apply();
        resumed.publish();

        assertEquals(List.of("snapshot", "apply:new", "snapshot", "snapshot"), provider.calls);
    }

    private static RuntimeResourceView resource(String fingerprint, String roleKey) {
        JsonObject body = state(roleKey);
        body.addProperty("expectedProviderFingerprint", fingerprint);
        return new RuntimeResourceView("server-permissions", PermissionRuntimeMaterializer.RESOURCE_KIND, 1,
            body, List.of(), List.of());
    }

    private static JsonObject state(String roleKey) {
        JsonObject body = new JsonObject();
        JsonArray roles = new JsonArray();
        JsonObject role = new JsonObject();
        role.addProperty("id", "role-" + roleKey);
        role.addProperty("providerKey", roleKey);
        role.addProperty("displayName", roleKey);
        role.add("parents", new JsonArray());
        role.add("permissions", new JsonArray());
        role.add("prefixes", new JsonArray());
        role.add("suffixes", new JsonArray());
        role.add("metadata", new JsonArray());
        role.add("unsupportedNodes", new JsonArray());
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
        private final List<String> calls = new ArrayList<>();
        private boolean failApply;

        FakeProvider(PermissionProviderSnapshot snapshot) { this.snapshot = snapshot; }
        @Override public PermissionProviderStatus status() { return null; }
        @Override public PermissionProviderSnapshot snapshot() { calls.add("snapshot"); return snapshot; }
        @Override public void apply(JsonObject desired) {
            String key = desired.getAsJsonArray("roles").get(0).getAsJsonObject().get("providerKey").getAsString();
            calls.add("apply:" + key);
            if (failApply) {
                snapshot = PermissionRuntimeMaterializerTest.snapshot("partial", desired);
                throw new IllegalStateException("injected partial failure");
            }
            snapshot = PermissionRuntimeMaterializerTest.snapshot("after", desired);
        }
        @Override public void restore(PermissionProviderSnapshot before) {
            if (snapshot.fingerprint().equals(before.fingerprint())) return;
            String key = before.state().getAsJsonArray("roles").get(0).getAsJsonObject().get("providerKey").getAsString();
            calls.add("restore:" + key);
            snapshot = before;
        }
        @Override public PermissionProviderUserPage users(String snapshotId, String cursor, int limit) {
            return new PermissionProviderUserPage(new JsonArray(), null, 0, true);
        }
        @Override public PermissionPlayerActionResult act(PermissionPlayerAction action) {
            return new PermissionPlayerActionResult(true, "success", null, action.providerKey());
        }
    }
}
