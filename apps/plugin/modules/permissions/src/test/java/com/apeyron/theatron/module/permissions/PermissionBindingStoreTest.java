package com.apeyron.theatron.module.permissions;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.File;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class PermissionBindingStoreTest {
    @TempDir Path directory;

    @Test
    void persistsTheAppliedDeploymentFingerprintAndAuthoredBindings() throws Exception {
        File file = directory.resolve("bindings.json").toFile();
        JsonObject desired = desired();
        PermissionBindingStore store = new PermissionBindingStore(file);
        store.markApplied(desired, "deployment-1", "fingerprint-1");
        store.promoteApplied(desired, "deployment-1", "fingerprint-1");

        PermissionBindingStore restored = new PermissionBindingStore(file);

        assertEquals("pro", restored.role("role-pro"));
        assertEquals("vip", restored.track("track-vip"));
        assertTrue(restored.isApplied("deployment-1", "fingerprint-1", desired));
    }

    @Test
    void persistsAnAppliedMarkerBeforePublicationSoRestartCanResume() throws Exception {
        File file = directory.resolve("bindings.json").toFile();
        JsonObject desired = desired();
        new PermissionBindingStore(file).markApplied(desired, "deployment-1", "fingerprint-1");

        PermissionBindingStore restored = new PermissionBindingStore(file);

        assertTrue(restored.isApplied("deployment-1", "fingerprint-1", desired));
        assertEquals(null, restored.deploymentId());
    }

    @Test
    void resolvesEffectiveProviderGroupsBackToStableRoleIds() throws Exception {
        PermissionBindingStore store = new PermissionBindingStore();
        store.promoteApplied(desired(), "deployment-1", "fingerprint-1");

        assertEquals(java.util.Set.of("role-pro"),
            store.roleIdsForProviderKeys(java.util.Set.of("pro", "unmanaged")));
    }

    private static JsonObject desired() {
        JsonObject desired = new JsonObject();
        JsonObject role = new JsonObject(); role.addProperty("id", "role-pro"); role.addProperty("providerKey", "pro");
        JsonArray roles = new JsonArray(); roles.add(role); desired.add("roles", roles);
        JsonObject track = new JsonObject(); track.addProperty("id", "track-vip"); track.addProperty("providerKey", "vip");
        JsonArray tracks = new JsonArray(); tracks.add(track); desired.add("tracks", tracks);
        return desired;
    }
}
