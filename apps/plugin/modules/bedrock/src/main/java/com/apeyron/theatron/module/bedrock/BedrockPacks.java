package com.apeyron.theatron.module.bedrock;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.chat.ChatPresentation;
import com.apeyron.theatron.api.runtime.RuntimeBedrockPackManifest;
import net.kyori.adventure.audience.Audience;
import net.kyori.adventure.text.Component;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.server.PluginEnableEvent;

import java.io.IOException;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * The Bedrock Pack's lifecycle on this server (ADR-0152 §3–§4): each publication's pack installed off
 * the main thread (ADR-0012), offered at every Bedrock login once Geyser is enabled, the rejoin notice,
 * Theatron's mappings removed when a committed plan drops Bedrock Support, and {@code customItems} in
 * the module status. A newer install request, or Bedrock Support turning off, drops an install that
 * has not started yet. Main thread, except the install and the removal themselves.
 *
 * <p>Geyser's pack event is subscribed as the module starts, before any pack is in service: Geyser
 * caches an event's listeners at its first Bedrock login and never adds a later one, so a listener
 * that waited for the pack missed every session until the server restarted.
 */
final class BedrockPacks implements Listener {
    private static final Component REJOIN = ChatPresentation.info("A new look for items is ready — rejoin to see it.");

    /** The running server as the pack lifecycle reads it; every call is on the main thread. */
    interface Server {
        /** Geyser's own folder, where {@code config.yml} and {@code custom_mappings} live. */
        Path geyserFolder();

        boolean geyserEnabled();

        /** The Bedrock players online, by XUID. */
        Map<String, Audience> bedrockPlayers();

        /** As {@link ProviderApis#onSessionPacks}. */
        Optional<Runnable> onSessionPacks(Consumer<ProviderApis.PackSession> listener);

        /** The player's XUID when they play on Bedrock. */
        Optional<String> xuid(UUID player);
    }

    private final BedrockPackInstaller installer;
    private final Server server;
    private final MainThread mainThread;
    private final AsyncExecutor async;
    private final Logger logger;
    /** Changed mappings a running Geyser reads only at its next start: new Custom Items wait for a restart. */
    private final Runnable itemsWaiting;
    private final Runnable statusChanged;
    private final BedrockPackSessions sessions = new BedrockPackSessions();
    /** The module's state is loaded: publications install from here on. */
    private boolean started;
    /** The published deployment's Bedrock Pack: null before the first publication, empty when it has none. */
    private volatile Optional<RuntimeBedrockPackManifest> wanted;
    /** Bumped on the main thread by every install request and by Bedrock Support turning off. */
    private volatile long requests;
    /** The committed plan no longer carries Bedrock Support: this module is on its way out. */
    private volatile boolean off;
    private volatile List<String> problems = List.of();
    private Runnable subscription;
    private boolean unseenReported;

    BedrockPacks(BedrockPackInstaller installer, Server server, MainThread mainThread, AsyncExecutor async,
                 Logger logger, Runnable itemsWaiting, Runnable statusChanged) {
        this.installer = installer;
        this.server = server;
        this.mainThread = mainThread;
        this.async = async;
        this.logger = logger;
        this.itemsWaiting = itemsWaiting;
        this.statusChanged = statusChanged;
    }

    /** A publication's Bedrock Pack, after it went live; from the kernel's runtime thread. */
    void published(Optional<RuntimeBedrockPackManifest> manifest) {
        mainThread.execute(() -> {
            wanted = manifest;
            if (started) install();
        });
    }

    /** Subscribes to Geyser's pack event now, as the module enables; see the class comment. */
    void listen() {
        subscribe();
    }

    void start() {
        started = true;
        install();
    }

    /**
     * A plan without Bedrock Support means the kernel removes this module: Theatron's own mappings
     * leave Geyser's folder with it, and nothing else there (ADR-0152 §4).
     */
    void planCommitted(boolean bedrockSupport) {
        if (!bedrockSupport) {
            bedrockSupportOff();
        } else if (off) {
            off = false;
            install();
        }
    }

    /** {@code customItems} while the server has a Bedrock Pack, else null. */
    BedrockStatus.CustomItems customItems(boolean restartPending) {
        Optional<RuntimeBedrockPackManifest> manifest = wanted;
        boolean hasPack = (manifest != null && manifest.isPresent()) || sessions.current().isPresent();
        return hasPack ? new BedrockStatus.CustomItems(restartPending, problems) : null;
    }

    void close() {
        if (subscription != null) subscription.run();
    }

    @EventHandler
    public void onPluginEnable(PluginEnableEvent event) {
        if (event.getPlugin().getName().equals(SetMember.GEYSER.pluginName)) subscribe();
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onJoin(PlayerJoinEvent event) {
        Player player = event.getPlayer();
        server.xuid(player.getUniqueId()).ifPresent(xuid -> joined(xuid, player.getName(), player));
    }

    /**
     * A Bedrock player in game whose session did not load the pack in service (it joined before the
     * pack was ready) is told to rejoin. One Geyser never asked about cannot be helped by a rejoin:
     * the console hears it once.
     */
    void joined(String xuid, String name, Audience player) {
        Optional<BedrockPackInstaller.Pack> current = sessions.current();
        if (current.isEmpty()) return;
        switch (sessions.loaded(xuid, current.get())) {
            case CURRENT -> { }
            case OTHER -> player.sendMessage(REJOIN);
            case UNSEEN -> {
                if (unseenReported) return;
                unseenReported = true;
                logger.warning("[Theatron] Geyser did not offer " + name + " the Bedrock Pack: Bedrock players "
                    + "see Custom Items without it until the server restarts.");
            }
        }
    }

    /** Downloads, verifies and installs the wanted Bedrock Pack off the main thread. */
    private void install() {
        Optional<RuntimeBedrockPackManifest> manifest = wanted;
        long request = ++requests;
        if (manifest == null || manifest.isEmpty() || off) {
            statusChanged.run();
            return;
        }
        Path geyser = server.geyserFolder();
        boolean geyserRunning = server.geyserEnabled();
        Set<String> keep = sessions.kept();
        async.execute(() -> {
            BedrockPackInstaller.Outcome outcome;
            synchronized (installer) {
                if (request != requests) return;
                outcome = installer.install(manifest.get(), geyser, keep);
            }
            mainThread.execute(() -> {
                if (request == requests) installed(outcome, geyserRunning);
            });
        });
    }

    private void installed(BedrockPackInstaller.Outcome outcome, boolean geyserRunning) {
        problems = outcome.problems();
        outcome.problems().forEach(problem -> logger.warning("[Theatron] " + problem));
        if (outcome.pack() != null) {
            Map<String, Audience> online = server.bedrockPlayers();
            sessions.install(outcome.pack(), online.keySet()).forEach(xuid -> online.get(xuid).sendMessage(REJOIN));
        }
        // Geyser registers Bedrock items only as it starts: one that already runs needs a restart.
        if (outcome.mappingsChanged() && geyserRunning) itemsWaiting.run();
        subscribe();
        statusChanged.run();
    }

    /** Offers the verified packs at every Bedrock login from the moment Geyser is enabled, pack or not. */
    private void subscribe() {
        if (subscription != null || !server.geyserEnabled()) return;
        subscription = server.onSessionPacks(session -> {
            try {
                sessions.offerTo(session);
            } catch (RuntimeException | LinkageError refused) {
                logger.log(Level.WARNING, "[Theatron] Geyser could not offer the Bedrock Pack.", refused);
            }
        }).orElse(null);
    }

    private void bedrockSupportOff() {
        off = true;
        requests++;
        Path geyser = server.geyserFolder();
        async.execute(() -> {
            synchronized (installer) {
                try {
                    if (BedrockPackInstaller.removeMappings(geyser)) {
                        logger.info("[Theatron] Bedrock Support is off: removed Geyser's custom_mappings/"
                            + BedrockPackInstaller.MAPPINGS + ".");
                    }
                } catch (IOException failure) {
                    logger.log(Level.WARNING, "[Theatron] Could not remove Geyser's custom_mappings/"
                        + BedrockPackInstaller.MAPPINGS + ".", failure);
                }
            }
        });
    }
}
