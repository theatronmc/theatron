package com.apeyron.theatron.module.permissions;

import org.bukkit.entity.Player;

/** Owns presentation cutover, refresh and provider-loss cleanup in one place. */
final class PermissionPresentationLifecycle implements AutoCloseable {
    private PermissionPresentationController current;

    void attach(PermissionPresentationController replacement) {
        close();
        current = replacement;
    }

    void publicationApplied() {
        if (current != null) current.refreshAll();
    }

    void playerActionApplied(Player player) {
        if (current != null) current.refresh(player);
    }

    @Override public void close() {
        if (current == null) return;
        current.close();
        current = null;
    }
}
