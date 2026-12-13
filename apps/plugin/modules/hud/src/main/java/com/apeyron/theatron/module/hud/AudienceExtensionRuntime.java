package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.audience.AudienceExtensionContract;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.UUID;
import net.kyori.adventure.bossbar.BossBar;
import net.kyori.adventure.text.Component;
import org.bukkit.Bukkit;

/** Initial vanilla display surface; the HUD module owns creation and removal. */
final class AudienceExtensionRuntime implements AudienceExtensionContract, AutoCloseable {
    private final Set<Registration> displays = new LinkedHashSet<>();
    private boolean active = true;
    @Override public Registration display(UUID playerId, String message) {
        if (!Bukkit.isPrimaryThread() || !active) throw new IllegalStateException("Audience extension contract is unavailable on this thread");
        if (message == null || message.length() > 4096) throw new IllegalArgumentException("Display text exceeds contract budget");
        var player = Bukkit.getPlayer(playerId);
        if (player == null || !player.isOnline()) throw new IllegalStateException("Player is no longer online");
        var bar = BossBar.bossBar(Component.text(message), 1, BossBar.Color.BLUE, BossBar.Overlay.PROGRESS);
        player.showBossBar(bar);
        Registration display = new Registration() {
            private boolean closed;
            @Override public void close() {
                if (closed) return;
                closed = true;
                displays.remove(this);
                player.hideBossBar(bar);
            }
        };
        displays.add(display);
        return display;
    }
    @Override public void close() {
        active = false;
        for (var display : Set.copyOf(displays)) display.close();
        displays.clear();
    }
}
