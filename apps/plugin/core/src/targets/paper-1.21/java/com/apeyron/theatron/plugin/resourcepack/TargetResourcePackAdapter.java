package com.apeyron.theatron.plugin.resourcepack;

import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;
import com.apeyron.theatron.plugin.runtime.RuntimeActivationAdapter;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerResourcePackStatusEvent;
import org.bukkit.plugin.java.JavaPlugin;

import java.util.Collection;
import java.util.Locale;
import java.util.UUID;
import java.util.logging.Logger;

/** Join-time resource-pack adapter for the paper-1.21 family (Bukkit pack API + status event). */
public final class TargetResourcePackAdapter implements Listener, AutoCloseable {

    private final ResourcePackDispatcher dispatcher;
    private final Logger logger;

    public TargetResourcePackAdapter(JavaPlugin plugin, ResourcePackDispatcher dispatcher) {
        this.dispatcher = dispatcher;
        logger = plugin.getLogger();
        plugin.getServer().getPluginManager().registerEvents(this, plugin);
    }

    public RuntimeActivationAdapter activationAdapter() {
        return new ResourcePackActivationAdapter(dispatcher, TargetResourcePackAdapter::onlinePlayers);
    }

    public ResourcePackDispatcher.Diagnostics diagnostics() {
        return dispatcher.diagnostics();
    }

    @EventHandler
    public void onJoin(PlayerJoinEvent event) {
        dispatcher.dispatch(new BukkitPlayer(event.getPlayer()));
    }

    @EventHandler
    public void onStatus(PlayerResourcePackStatusEvent event) {
        ResourcePackDispatcher.ClientStatus status =
            ResourcePackDispatcher.ClientStatus.valueOf(event.getStatus().name());
        dispatcher.clientResult(event.getID(), status).ifPresent(result -> logger.info(
            "event=resource_pack.client_result result=" + result.name().toLowerCase(Locale.ROOT)
                + " packId=" + event.getID()
                + " playerId=" + event.getPlayer().getUniqueId()
                + " status=" + status.name().toLowerCase(Locale.ROOT)));
    }

    @Override
    public void close() {
        PlayerJoinEvent.getHandlerList().unregister(this);
        PlayerResourcePackStatusEvent.getHandlerList().unregister(this);
    }

    private record BukkitPlayer(Player player) implements ResourcePackDispatcher.PlayerPort {
        @Override public boolean connected() { return player.isOnline(); }
        @Override public void request(RuntimeResourcePackManifest manifest) {
            send(player, manifest);
        }
        @Override public void remove(UUID packId) { player.removeResourcePack(packId); }
    }

    private static Collection<ResourcePackDispatcher.PlayerPort> onlinePlayers() {
        return Bukkit.getOnlinePlayers().stream()
            .map(BukkitPlayer::new)
            .map(ResourcePackDispatcher.PlayerPort.class::cast)
            .toList();
    }

    static void send(Player player, RuntimeResourcePackManifest manifest) {
        player.addResourcePack(manifest.uuid(), manifest.uri().toString(), hex(manifest.minecraftSha1()),
            manifest.prompt(), manifest.required());
    }

    private static byte[] hex(String value) {
        byte[] bytes = new byte[value.length() / 2];
        for (int i = 0; i < bytes.length; i++) {
            bytes[i] = (byte) Integer.parseInt(value.substring(i * 2, i * 2 + 2), 16);
        }
        return bytes;
    }
}
