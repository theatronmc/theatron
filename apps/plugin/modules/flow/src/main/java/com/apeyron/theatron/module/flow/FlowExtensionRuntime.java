package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.flow.FlowExtensionContract;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.UUID;
import java.util.function.BiConsumer;
import java.util.logging.Level;
import net.kyori.adventure.text.Component;
import org.bukkit.Bukkit;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;

/** Module-owned event normalization and basic player messaging for extensions. */
final class FlowExtensionRuntime implements FlowExtensionContract, Listener, AutoCloseable {
    private final ModuleContext context;
    private final Set<BiConsumer<UUID, String>> joins = new LinkedHashSet<>();
    private boolean active = true;
    FlowExtensionRuntime(ModuleContext context) { this.context = context; }
    private void requireActive() {
        if (!Bukkit.isPrimaryThread() || !active) throw new IllegalStateException("Flow extension contract is unavailable on this thread");
    }
    @Override public Registration onJoin(BiConsumer<UUID, String> listener) {
        requireActive();
        joins.add(listener);
        return () -> joins.remove(listener);
    }
    @Override public void message(UUID playerId, String message) {
        requireActive();
        if (message == null || message.length() > 4096) throw new IllegalArgumentException("Message exceeds contract budget");
        var player = Bukkit.getPlayer(playerId);
        if (player == null || !player.isOnline()) throw new IllegalStateException("Player is no longer online");
        player.sendMessage(Component.text(message));
    }
    @EventHandler(priority = EventPriority.MONITOR)
    public void onJoin(PlayerJoinEvent event) {
        if (!active) return;
        for (var listener : Set.copyOf(joins)) {
            try { listener.accept(event.getPlayer().getUniqueId(), event.getPlayer().getName()); }
            catch (RuntimeException failure) { context.logger().log(Level.WARNING, "Extension join subscription failed", failure); }
        }
    }
    @Override public void close() { active = false; joins.clear(); }
}
