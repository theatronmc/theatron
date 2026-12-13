package com.apeyron.theatron.plugin.resourcepack;

import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;
import com.apeyron.theatron.plugin.runtime.RuntimeActivationAdapter;
import net.kyori.adventure.resource.ResourcePackInfo;
import net.kyori.adventure.resource.ResourcePackRequest;
import net.kyori.adventure.text.Component;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.plugin.java.JavaPlugin;

import java.util.Collection;
import java.util.Locale;
import java.util.UUID;
import java.util.logging.Logger;

/** Join-time resource-pack adapter for the paper-26 family (Adventure resource-pack request + callback). */
public final class TargetResourcePackAdapter implements Listener, AutoCloseable {

    private final ResourcePackDispatcher dispatcher;
    private final Logger logger;

    public TargetResourcePackAdapter(JavaPlugin plugin, ResourcePackDispatcher dispatcher) {
        this.dispatcher = dispatcher;
        logger = plugin.getLogger();
        plugin.getServer().getPluginManager().registerEvents(this, plugin);
    }

    public RuntimeActivationAdapter activationAdapter() {
        return new ResourcePackActivationAdapter(dispatcher, this::onlinePlayers);
    }

    public ResourcePackDispatcher.Diagnostics diagnostics() {
        return dispatcher.diagnostics();
    }

    @EventHandler
    public void onJoin(PlayerJoinEvent event) {
        dispatcher.dispatch(new BukkitPlayer(event.getPlayer(), dispatcher, logger));
    }

    @Override
    public void close() {
        PlayerJoinEvent.getHandlerList().unregister(this);
    }

    private record BukkitPlayer(
        Player player,
        ResourcePackDispatcher dispatcher,
        Logger logger
    ) implements ResourcePackDispatcher.PlayerPort {
        @Override public boolean connected() { return player.isOnline(); }

        @Override
        public void request(RuntimeResourcePackManifest manifest) {
            player.sendResourcePacks(TargetResourcePackAdapter.request(manifest, (packId, status) ->
                dispatcher.clientResult(packId, status).ifPresent(result -> logger.info(
                    "event=resource_pack.client_result result=" + result.name().toLowerCase(Locale.ROOT)
                        + " packId=" + packId
                        + " playerId=" + player.getUniqueId()
                        + " status=" + status.name().toLowerCase(Locale.ROOT)))));
        }
        @Override public void remove(UUID packId) { player.removeResourcePacks(packId); }
    }

    private Collection<ResourcePackDispatcher.PlayerPort> onlinePlayers() {
        return Bukkit.getOnlinePlayers().stream()
            .map(player -> new BukkitPlayer(player, dispatcher, logger))
            .map(ResourcePackDispatcher.PlayerPort.class::cast)
            .toList();
    }

    static ResourcePackRequest request(RuntimeResourcePackManifest manifest, StatusSink statuses) {
        ResourcePackInfo info = ResourcePackInfo.resourcePackInfo(
            manifest.uuid(), manifest.uri(), manifest.minecraftSha1());
        return ResourcePackRequest.resourcePackRequest()
            .packs(info)
            .callback((packId, status, ignored) -> statuses.accept(
                packId, ResourcePackDispatcher.ClientStatus.valueOf(status.name())))
            .replace(false)
            .required(manifest.required())
            .prompt(Component.text(manifest.prompt()))
            .build();
    }

    @FunctionalInterface
    interface StatusSink {
        void accept(UUID packId, ResourcePackDispatcher.ClientStatus status);
    }
}
