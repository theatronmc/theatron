package com.apeyron.theatron.module.permissions;

import org.bukkit.entity.Player;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class PermissionPresentationLifecycleTest {
    @Test
    void routesPublicationAndPlayerActionsAndCleansUpOnProviderLoss() {
        PermissionPresentationLifecycle lifecycle = new PermissionPresentationLifecycle();
        FakeController first = new FakeController();
        Player player = null;
        lifecycle.attach(first);
        lifecycle.publicationApplied();
        lifecycle.playerActionApplied(player);
        assertEquals(1, first.refreshAlls);
        assertEquals(1, first.playerRefreshes);

        FakeController replacement = new FakeController();
        lifecycle.attach(replacement);
        assertEquals(1, first.closes);
        lifecycle.close();
        assertEquals(1, replacement.closes);
        lifecycle.publicationApplied();
        lifecycle.playerActionApplied(player);
        assertEquals(0, replacement.refreshAlls);
        assertEquals(0, replacement.playerRefreshes);
    }

    private static final class FakeController implements PermissionPresentationController {
        private int refreshAlls;
        private int playerRefreshes;
        private int closes;
        @Override public void refreshAll() { refreshAlls += 1; }
        @Override public void refresh(Player player) { playerRefreshes += 1; }
        @Override public void close() { closes += 1; }
    }
}
