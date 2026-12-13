package com.apeyron.theatron.module.permissions;

import org.bukkit.entity.Player;

/** Lifecycle operations the module invokes after provider-backed state changes. */
interface PermissionPresentationController extends AutoCloseable {
    void refreshAll();
    void refresh(Player player);
    @Override void close();
}
