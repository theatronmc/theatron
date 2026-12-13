package com.apeyron.theatron.module.permissions;

import com.apeyron.theatron.api.Registration;
import java.util.UUID;
import java.util.function.Consumer;
import org.bukkit.entity.Player;

/** Provider-neutral read and invalidation seam used by presentation surfaces. */
interface PermissionPresentationSource {
    PermissionPresentation effectivePresentation(Player player);
    Registration onInvalidated(Consumer<UUID> listener);
}
