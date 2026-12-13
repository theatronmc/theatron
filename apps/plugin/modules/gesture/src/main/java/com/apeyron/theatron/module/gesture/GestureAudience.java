package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.RenderTarget;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import org.bukkit.Bukkit;

interface GestureAudience {
    boolean primaryThread();
    boolean current(RenderTarget target);
    Set<UUID> trackers(RenderTarget target);
    boolean connected(UUID viewer);

    static GestureAudience bukkit() {
        return new GestureAudience() {
            @Override public boolean primaryThread() { return Bukkit.isPrimaryThread(); }
            @Override public boolean current(RenderTarget target) {
                var entity = Bukkit.getEntity(target.entityId());
                return entity != null && entity.isValid() && entity.getEntityId() == target.entityNetworkId()
                    && entity.getWorld().getUID().equals(target.world().id());
            }
            @Override public Set<UUID> trackers(RenderTarget target) {
                var entity = Bukkit.getEntity(target.entityId());
                if (entity == null) return Set.of();
                Set<UUID> result = new HashSet<>();
                for (var player : entity.getTrackedBy()) if (player.isOnline()
                    && player.getWorld().getUID().equals(target.world().id())) result.add(player.getUniqueId());
                return result;
            }
            @Override public boolean connected(UUID viewer) {
                var player = Bukkit.getPlayer(viewer);
                return player != null && player.isOnline();
            }
        };
    }
}
