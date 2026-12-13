package com.apeyron.theatron.module.permissions;

import com.apeyron.theatron.api.permission.PermissionProvider;
import com.apeyron.theatron.api.permission.PermissionProviderSnapshot;
import com.apeyron.theatron.api.permission.PermissionProviderStatus;
import com.apeyron.theatron.api.permission.PermissionProviderUserPage;
import com.apeyron.theatron.api.permission.PermissionPlayerAction;
import com.apeyron.theatron.api.permission.PermissionPlayerActionResult;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class RuntimeCoherentPermissionProviderTest {
    @Test
    void structuralApplyAndRestoreBecomeVisibleBeforeReturning() throws Exception {
        FakeProvider delegate = new FakeProvider();
        RecordingCache cache = new RecordingCache(delegate.events);
        PermissionProvider provider = new RuntimeCoherentPermissionProvider(delegate, cache);

        provider.apply(new JsonObject());
        provider.restore(snapshot());

        assertEquals(List.of("apply", "invalidate-all", "restore", "invalidate-all"), delegate.events);
    }

    @Test
    void failedStructuralMutationDoesNotClaimRuntimeCoherence() {
        FakeProvider delegate = new FakeProvider();
        delegate.failApply = true;
        RecordingCache cache = new RecordingCache(delegate.events);
        PermissionProvider provider = new RuntimeCoherentPermissionProvider(delegate, cache);

        assertThrows(IllegalStateException.class, () -> provider.apply(new JsonObject()));

        assertEquals(List.of("apply"), delegate.events);
    }

    @Test
    void successfulPlayerActionInvalidatesOnlyThatPlayer() throws Exception {
        FakeProvider delegate = new FakeProvider();
        RecordingCache cache = new RecordingCache(delegate.events);
        PermissionProvider provider = new RuntimeCoherentPermissionProvider(delegate, cache);
        UUID playerId = UUID.fromString("00000000-0000-0000-0000-000000000123");

        provider.act(new PermissionPlayerAction(playerId, PermissionPlayerAction.Type.ASSIGN, "vip"));

        assertEquals(List.of("act:" + playerId, "invalidate:" + playerId), delegate.events);
    }

    @Test
    void rejectedPlayerActionLeavesRuntimeCacheUntouched() throws Exception {
        FakeProvider delegate = new FakeProvider();
        delegate.actionResult = new PermissionPlayerActionResult(false, "missing-binding", null, null);
        RecordingCache cache = new RecordingCache(delegate.events);
        PermissionProvider provider = new RuntimeCoherentPermissionProvider(delegate, cache);
        UUID playerId = UUID.fromString("00000000-0000-0000-0000-000000000123");

        provider.act(new PermissionPlayerAction(playerId, PermissionPlayerAction.Type.ASSIGN, "missing"));

        assertEquals(List.of("act:" + playerId), delegate.events);
    }

    private static PermissionProviderSnapshot snapshot() {
        JsonObject state = new JsonObject();
        state.add("roles", new JsonArray());
        state.add("tracks", new JsonArray());
        return new PermissionProviderSnapshot("before", state);
    }

    private static final class RecordingCache implements PermissionRuntimeCache {
        private final List<String> events;
        private RecordingCache(List<String> events) { this.events = events; }
        @Override public void invalidateAllLoaded() { events.add("invalidate-all"); }
        @Override public void invalidate(UUID playerId) { events.add("invalidate:" + playerId); }
    }

    private static final class FakeProvider implements PermissionProvider {
        private final List<String> events = new ArrayList<>();
        private boolean failApply;
        private PermissionPlayerActionResult actionResult =
            new PermissionPlayerActionResult(true, "success", null, "vip");

        @Override public PermissionProviderStatus status() { return null; }
        @Override public PermissionProviderSnapshot snapshot() { return RuntimeCoherentPermissionProviderTest.snapshot(); }
        @Override public void apply(JsonObject desired) {
            events.add("apply");
            if (failApply) throw new IllegalStateException("injected failure");
        }
        @Override public void restore(PermissionProviderSnapshot before) { events.add("restore"); }
        @Override public PermissionProviderUserPage users(String snapshotId, String cursor, int limit) {
            return new PermissionProviderUserPage(new JsonArray(), null, 0, true);
        }
        @Override public PermissionPlayerActionResult act(PermissionPlayerAction action) {
            events.add("act:" + action.playerUuid());
            return actionResult;
        }
    }
}
