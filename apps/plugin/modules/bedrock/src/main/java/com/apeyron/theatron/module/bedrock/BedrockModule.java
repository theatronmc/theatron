package com.apeyron.theatron.module.bedrock;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.api.provider.ManagedProviders;
import com.apeyron.theatron.api.provider.ManagedProviders.Origin;
import com.apeyron.theatron.api.ui.PromptInput;
import com.apeyron.theatron.api.ui.UiRenderers;
import com.apeyron.theatron.api.ui.ViewerFacts;
import net.kyori.adventure.audience.Audience;
import net.kyori.adventure.text.Component;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.plugin.Plugin;

import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import java.util.logging.Level;

/**
 * Bedrock Support on a server whose plan carries a Bedrock Provider Set (ADR-0147, Sprint 194.4).
 * The kernel provisions the Set's jars; this module owns everything Bedrock-specific around them:
 * Geyser's one-time seed, Geyser's PROXY protocol towards Paper, ViaVersion's {@code block-versions},
 * the Java-access guard, the Bedrock Pack (ADR-0152: offered at each Bedrock login, its mappings in
 * Geyser's {@code custom_mappings/theatron.json}), the restart prompt and the
 * {@code moduleHealth.bedrock} status. For the {@code ui} module it states Floodgate
 * players' Viewer Traits and contributes the Bedrock Prompt renderer (ADR-0151, Sprint 197.4): the
 * line as a speech bubble above the speaker, the choices in the action bar. Gesture, HUD and bed
 * presentation are untouched (ADR-0147 §8).
 *
 * <p>Threading (ADR-0012): state and provider files are read and written on the module's async
 * executor; the main thread only reads in-memory state, provider APIs and Paper's plugin table.
 */
public final class BedrockModule implements TheatronModule {
    private static final String ADMIN_PERMISSION = "theatron.admin";
    private static final long STATUS_PERIOD_TICKS = 20L * 30;

    private ModuleContext context;
    private ManagedProviders providers;
    private Path pluginsFolder;
    private Path stateFile;
    private volatile BedrockState state;
    /** Set members the last batch could not place; retried by the next notice. */
    private volatile List<String> downloadProblems = List.of();
    /** Why ViaVersion still blocks Geyser, or its file was left alone; null when nothing does. */
    private volatile String viaProblem;
    /** Why Geyser's connection into Paper fails the PROXY protocol, until the restart that fixes it. */
    private volatile String geyserProxyProblem;
    /** Geyser still listens where the host's pinned Bedrock port is not, until the restart. */
    private volatile String geyserPortProblem;
    private final AtomicBoolean seedInFlight = new AtomicBoolean();
    private BedrockViewers viewers;
    private BedrockPacks packs;

    @Override
    public void onLoad(ModuleContext context) {
        this.context = context;
    }

    @Override
    public void onEnable() {
        try {
            providers = context.managedProviders();
        } catch (UnsupportedOperationException | LinkageError olderKernel) {
            throw new IllegalStateException("bedrock requires a kernel with the managed-provider ledger");
        }
        pluginsFolder = Bukkit.getPluginsFolder().toPath();
        stateFile = context.dataFolder().toPath().resolve("state.json");
        packs = new BedrockPacks(
            new BedrockPackInstaller(context.dataFolder().toPath().resolve("packs"), PackDownload::to),
            packServer(), context.mainThread(), context.async(), context.logger(), this::itemsWaiting,
            this::publishStatus);
        context.runtimeMaterializers().register(new BedrockPackMaterializer(packs::published));
        context.listeners().register(packs);
        packs.listen();
        context.listeners().register(new Joins());
        startViewers();
        context.async().execute(() -> {
            BedrockState read = BedrockState.read(stateFile);
            BedrockState booted = read.boot();
            if (!booted.equals(read)) persist(booted);
            context.mainThread().execute(() -> start(booted));
        });
        context.logger().info("Theatron module enabled: bedrock");
    }

    @Override
    public void onDisable() {
        // What this module told `ui` is not in the kernel's ledger: withdraw it so Bedrock players
        // fall back to the chat renderer.
        if (viewers != null) viewers.close();
        if (packs != null) packs.close();
    }

    /** Floodgate players' traits and the Bedrock Prompt renderer (ADR-0151, Sprint 197.4). */
    private void startViewers() {
        viewers = new BedrockViewers(ProviderApis::floodgatePlayer);
        context.listeners().register(viewers);
        context.capabilities().watch(ViewerFacts.CAPABILITY,
            facts -> viewers.factsAvailable(facts, Bukkit.getOnlinePlayers()), viewers::factsUnavailable);
        // PacketEvents is optional here: without it Bedrock Support still runs and Bedrock players
        // read conversations in chat, never a failed module.
        if (!Bukkit.getPluginManager().isPluginEnabled("packetevents") || !PacketBubbles.available()) {
            context.logger().warning("[Theatron] PacketEvents is not running: Bedrock players get chat dialogue.");
            return;
        }
        BubblePromptRenderer bubbles = new BubblePromptRenderer(new PacketBubbles(),
            viewer -> ProviderApis.floodgateTouch(viewer.getUniqueId()).orElse(false),
            () -> context.capabilities().find(PromptInput.CAPABILITY).orElse(null));
        context.listeners().register(bubbles);
        context.mainThread().repeating(1, 1, bubbles::tick);
        context.capabilities().watch(UiRenderers.CAPABILITY,
            renderers -> viewers.renderersAvailable(renderers, bubbles), viewers::renderersUnavailable);
    }

    private void start(BedrockState booted) {
        state = booted;
        syncViaVersion(booted.running());
        syncGeyserProxyProtocol();
        syncGeyserPort();
        providers.onPlanCommitted(this::onPlanCommitted);
        context.mainThread().repeating(1, STATUS_PERIOD_TICKS, this::tick);
        packs.start();
    }

    /** The plan the kernel committed: stage or run its Set, and keep ViaVersion's list in step. */
    private void onPlanCommitted(ManagedProviders.PlanCommit commit) {
        BedrockSection section;
        try {
            section = commit.section("bedrock")
                .map(json -> BedrockSection.fromPlan(json, commit.plan())).orElse(null);
        } catch (IllegalArgumentException invalid) {
            context.logger().warning("[Theatron] Ignoring an invalid Bedrock plan section: " + invalid.getMessage());
            return;
        }
        BedrockState previous = state;
        // A Set with a member that could not be placed is neither staged nor running: what is on
        // disk is still the previous Set (plus whatever members did land), and the status says so.
        downloadProblems = commit.providerFailures().entrySet().stream()
            .map(failure -> failure.getKey() + " download failed: " + failure.getValue())
            .sorted().toList();
        BedrockState next = downloadProblems.isEmpty()
            ? previous.committed(section, commit.restartPending()) : previous;
        state = next;
        if (!next.equals(previous)) persist(next);
        announce(previous, next);
        packs.planCommitted(section != null);
        // Written as the Set is staged, i.e. before the restart ViaVersion reads it on.
        syncViaVersion(section);
        // Likewise before the restart a freshly installed Geyser first starts on.
        syncGeyserProxyProtocol();
        publishStatus();
    }

    private void tick() {
        publishStatus();
        attemptGeyserSeed();
    }

    /** The console and the ops online hear each entry that now waits for a restart, once. */
    private void announce(BedrockState previous, BedrockState next) {
        List<String> versions = runningBedrockVersions();
        for (BedrockState.Pending entry : RestartPrompt.appeared(previous, next)) {
            context.logger().warning(RestartPrompt.consoleLine(entry, versions));
            List<Component> prompt = RestartPrompt.messages(entry, versions);
            Bukkit.getOnlinePlayers().stream()
                .filter(player -> player.hasPermission(ADMIN_PERMISSION))
                .forEach(player -> prompt.forEach(player::sendMessage));
        }
    }

    /** Geyser read the new mappings only at its next start: its Bedrock items wait for the restart. */
    private void itemsWaiting() {
        BedrockState previous = state;
        state = previous.itemsChanged();
        announce(previous, state);
    }

    /** The running server as the Bedrock Pack's lifecycle reads it; each call is an in-memory read. */
    private BedrockPacks.Server packServer() {
        return new BedrockPacks.Server() {
            /** As the running Geyser says, else as Paper loaded it, else its default. */
            @Override public Path geyserFolder() {
                return ProviderApis.geyserFolder().orElseGet(() -> {
                    Plugin geyser = Bukkit.getPluginManager().getPlugin(SetMember.GEYSER.pluginName);
                    return geyser != null ? geyser.getDataFolder().toPath()
                        : pluginsFolder.resolve(SetMember.GEYSER.pluginName);
                });
            }

            @Override public boolean geyserEnabled() {
                return Bukkit.getPluginManager().isPluginEnabled(SetMember.GEYSER.pluginName);
            }

            @Override public Map<String, Audience> bedrockPlayers() {
                Map<String, Audience> players = new HashMap<>();
                for (Player player : Bukkit.getOnlinePlayers()) {
                    ProviderApis.floodgateXuid(player.getUniqueId()).ifPresent(xuid -> players.put(xuid, player));
                }
                return players;
            }

            @Override public Optional<Runnable> onSessionPacks(Consumer<ProviderApis.PackSession> listener) {
                return ProviderApis.onSessionPacks(BedrockModule.this, listener);
            }

            @Override public Optional<String> xuid(UUID player) {
                return ProviderApis.floodgateXuid(player);
            }
        };
    }

    /**
     * ADR-0147 §7, spike §3: the kernel set {@code geyserUdpPort=server} before Geyser started on
     * this first boot, so Geyser listens on the Java port and wrote its own complete file. Now one
     * key makes that permanent, once, and never for a Geyser the operator brought (adopted).
     */
    private void attemptGeyserSeed() {
        String geyser = SetMember.GEYSER.pluginName;
        if (!geyserSeedDue(providers, Bukkit.getPluginManager().isPluginEnabled(geyser))) return;
        if (!seedInFlight.compareAndSet(false, true)) return;
        Path config = pluginsFolder.resolve(geyser).resolve("config.yml");
        OptionalInt pinned = hostPinnedPort();
        context.async().execute(() -> {
            try {
                // A host that pins the port (the Theatron Launcher) needs the clone off, never on.
                ProviderConfigs.GeyserSeed outcome = pinned.isPresent()
                    ? ProviderConfigs.GeyserSeed.DONE : ProviderConfigs.seedGeyser(config);
                if (outcome == ProviderConfigs.GeyserSeed.WAITING) {
                    seedInFlight.set(false);
                    return;
                }
                if (outcome == ProviderConfigs.GeyserSeed.UNSUPPORTED) {
                    context.logger().warning("[Theatron] Geyser's config.yml has no bedrock section this seed "
                        + "understands; clone-remote-port was not set. The seed is not retried.");
                } else if (pinned.isPresent()) {
                    context.logger().info("[Theatron] Geyser listens on the host's Bedrock port "
                        + pinned.getAsInt() + " on every start (-DgeyserUdpPort).");
                } else {
                    context.logger().info("[Theatron] Geyser now listens on the Java port on every start "
                        + "(bedrock.clone-remote-port: true). This file is never written again.");
                }
                // Recorded by the kernel's own worker; this task does not wait for it.
                providers.completeSeed(geyser).whenComplete((ignored, failure) -> {
                    if (failure != null) {
                        context.logger().log(Level.WARNING,
                            "[Theatron] Could not record Geyser's seed; retrying later.", failure);
                    }
                    seedInFlight.set(false);
                });
            } catch (Exception failure) {
                context.logger().log(Level.WARNING, "[Theatron] Geyser's first-install seed failed; retrying later.", failure);
                seedInFlight.set(false);
            }
        });
    }

    /** Only a Geyser Theatron installed, whose seed is still pending, running on this boot. */
    static boolean geyserSeedDue(ManagedProviders providers, boolean geyserEnabled) {
        String geyser = SetMember.GEYSER.pluginName;
        return geyserEnabled && providers.origin(geyser).orElse(null) == Origin.INSTALLED
            && providers.seedPending(geyser);
    }

    private void syncViaVersion(BedrockSection section) {
        if (section == null) return;
        if (providers.origin(SetMember.VIAVERSION.pluginName).isEmpty()) return;
        // The list is the Set's only in a configuration Theatron's own install created; any other
        // is the operator's and loses only Geyser's exact entry, as an adopted one does (ADR-0147 §7).
        Origin origin = providers.ownsConfiguration(SetMember.VIAVERSION.pluginName)
            ? Origin.INSTALLED : Origin.ADOPTED;
        Path config = pluginsFolder.resolve(SetMember.VIAVERSION.pluginName).resolve("config.yml");
        OptionalInt geyserProtocol = ProviderApis.geyser().map(ProviderApis.GeyserObservation::javaProtocol)
            .filter(protocol -> protocol > 0).map(OptionalInt::of).orElse(OptionalInt.empty());
        context.async().execute(() -> {
            try {
                var sync = ProviderConfigs.syncViaBlockVersions(config, origin, section, geyserProtocol);
                viaProblem = sync.problem();
                if (sync.problem() != null) context.logger().warning("[Theatron] " + sync.problem());
                if (sync.changed()) {
                    context.logger().info(origin == Origin.INSTALLED
                        ? "[Theatron] ViaVersion block-versions set to " + section.viaBlockVersions()
                            + "; it applies at the next restart."
                        : "[Theatron] Removed Geyser's Java version " + section.geyserJavaVersion()
                            + " from the operator's ViaVersion block-versions; nothing else was changed.");
                }
            } catch (Exception failure) {
                context.logger().log(Level.WARNING, "[Theatron] Could not update ViaVersion's block-versions.", failure);
            }
        });
    }

    /**
     * Geyser sends the PROXY header into Paper exactly when Paper expects one. A Theatron Launcher
     * server always expects it (ADR-0150), as does any Paper behind a PROXY-speaking front; without
     * it Paper closes every Bedrock connection ("End of stream"). A Geyser Theatron installed is
     * kept in step, before its first start too; the operator's own Geyser, or a configuration their
     * earlier install left behind, is only reported.
     */
    private void syncGeyserProxyProtocol() {
        String geyser = SetMember.GEYSER.pluginName;
        if (providers.origin(geyser).isEmpty()) {
            geyserProxyProblem = null;
            return;
        }
        boolean ours = providers.ownsConfiguration(geyser);
        boolean running = Bukkit.getPluginManager().isPluginEnabled(geyser);
        Path config = pluginsFolder.resolve(geyser).resolve("config.yml");
        Path paperGlobal = pluginsFolder.toAbsolutePath().getParent().resolve("config").resolve("paper-global.yml");
        context.async().execute(() -> {
            try {
                boolean paperProxy = ProviderConfigs.paperProxyProtocol(paperGlobal);
                if (!ours) {
                    Boolean geyserProxy = ProviderConfigs.geyserProxyProtocol(config);
                    geyserProxyProblem = geyserProxy != null && geyserProxy != paperProxy
                        ? "Geyser advanced.java.use-haproxy-protocol is " + geyserProxy
                            + " but Paper proxy-protocol is " + paperProxy
                        : null;
                    if (geyserProxyProblem != null) context.logger().warning("[Theatron] " + geyserProxyProblem);
                    return;
                }
                switch (ProviderConfigs.syncGeyserProxyProtocol(config, paperProxy)) {
                    case WRITTEN -> {
                        context.logger().info("[Theatron] Geyser advanced.java.use-haproxy-protocol set to "
                            + paperProxy + " to match Paper's proxy-protocol"
                            + (running ? "; it applies at the next restart." : "."));
                        // The running Geyser read the old value: Bedrock players cannot join until then.
                        if (running) geyserProxyProblem = "Geyser's PROXY protocol setting changed; restart the server";
                    }
                    case CREATED -> context.logger().info("[Theatron] Geyser will send the PROXY header Paper "
                        + "expects from its first start (advanced.java.use-haproxy-protocol: true).");
                    case UNSUPPORTED -> {
                        geyserProxyProblem = "Geyser config left unchanged: no advanced.java.use-haproxy-protocol line";
                        context.logger().warning("[Theatron] " + geyserProxyProblem);
                    }
                    // A change written earlier in this process still waits for its restart.
                    case UNCHANGED -> { }
                }
            } catch (Exception failure) {
                context.logger().log(Level.WARNING, "[Theatron] Could not align Geyser's PROXY protocol with Paper.", failure);
            }
        });
    }

    /** {@code -DgeyserUdpPort=<n>} on the JVM: the host's own Bedrock port (ADR-0147). */
    private static OptionalInt hostPinnedPort() {
        return ProviderConfigs.hostPinnedPort(System.getProperty("geyserUdpPort"));
    }

    /**
     * A host that pins the Bedrock port (the Theatron Launcher, on its front door's port) needs
     * Geyser's {@code clone-remote-port} off: Geyser lets the clone win over the property, and the
     * cloned Java port is the launcher's internal, changing one. Only in a configuration Theatron's
     * own install created.
     */
    private void syncGeyserPort() {
        String geyser = SetMember.GEYSER.pluginName;
        OptionalInt pinned = hostPinnedPort();
        if (pinned.isEmpty() || !providers.ownsConfiguration(geyser)) return;
        // A running Geyser that already listens on the pinned port needs no restart for it.
        boolean elsewhere = Bukkit.getPluginManager().isPluginEnabled(geyser) && ProviderApis.geyser()
            .map(ProviderApis.GeyserObservation::listeningPort)
            .filter(port -> port > 0 && port != pinned.getAsInt()).isPresent();
        Path config = pluginsFolder.resolve(geyser).resolve("config.yml");
        context.async().execute(() -> {
            try {
                if (ProviderConfigs.disableCloneRemotePort(config) == ProviderConfigs.GeyserEdit.WRITTEN) {
                    context.logger().info("[Theatron] Geyser bedrock.clone-remote-port turned off: Bedrock "
                        + "players use the host's port " + pinned.getAsInt()
                        + (elsewhere ? " from the next restart." : "."));
                    if (elsewhere) geyserPortProblem = "Geyser moves to Bedrock port " + pinned.getAsInt()
                        + " at the next restart; restart the server";
                }
            } catch (Exception failure) {
                context.logger().log(Level.WARNING, "[Theatron] Could not align Geyser's Bedrock port.", failure);
            }
        });
    }

    private void publishStatus() {
        BedrockState current = state;
        if (current == null) return;
        var plugins = Bukkit.getPluginManager();
        boolean geyserEnabled = plugins.isPluginEnabled(SetMember.GEYSER.pluginName);
        Map<String, String> origins = new java.util.TreeMap<>();
        for (SetMember member : SetMember.values()) {
            providers.origin(member.pluginName).ifPresent(origin -> origins.put(member.project, origin.wire()));
        }
        List<String> problems = new java.util.ArrayList<>(downloadProblems);
        String via = viaProblem;
        if (via != null) problems.add(via);
        String proxy = geyserProxyProblem;
        if (proxy != null) problems.add(proxy);
        String port = geyserPortProblem;
        if (port != null) problems.add(port);
        context.publishHealth(BedrockStatus.evaluate(
            current,
            geyserEnabled,
            plugins.isPluginEnabled(SetMember.FLOODGATE.pluginName),
            geyserEnabled ? ProviderApis.geyser() : Optional.empty(),
            origins,
            plugins::isPluginEnabled,
            problems)
            .withCustomItems(packs.customItems(current.itemsWaiting()))
            .toJson());
    }

    private List<String> runningBedrockVersions() {
        return ProviderApis.geyser().map(ProviderApis.GeyserObservation::bedrockVersions)
            .orElseGet(() -> state != null && state.running() != null ? state.running().bedrockVersions() : List.of());
    }

    private void persist(BedrockState snapshot) {
        context.async().execute(() -> {
            // Two writes may run out of order on the pool; each writes the newest state it can see.
            synchronized (this) {
                BedrockState latest = state == null ? snapshot : state;
                try {
                    latest.write(stateFile);
                } catch (Exception failure) {
                    context.logger().log(Level.WARNING, "[Theatron] Could not save the Bedrock Set state.", failure);
                }
            }
        });
    }

    /** The guard's lookups against the running server; each call is an in-memory read. */
    private JavaAccessGuard.Probe probe() {
        return new JavaAccessGuard.Probe() {
            @Override public boolean guarded() {
                return providers.origin(SetMember.VIAVERSION.pluginName).orElse(null) == Origin.INSTALLED
                    && Bukkit.getPluginManager().isPluginEnabled(SetMember.VIAVERSION.pluginName);
            }
            @Override public Optional<Boolean> floodgatePlayer(UUID player) { return ProviderApis.floodgatePlayer(player); }
            @Override public OptionalInt viaPlayerProtocol(UUID player) { return ProviderApis.viaPlayerProtocol(player); }
            @Override public OptionalInt viaServerProtocol() { return ProviderApis.viaServerProtocol(); }
            @Override public OptionalInt paperProtocol() { return ProviderApis.paperProtocol(); }
        };
    }

    /**
     * The join is the earliest event where ViaVersion knows a client's protocol on every lane: it
     * registers the connection when the server sends Login Success, after (Async)PlayerPreLogin and
     * PlayerLogin. Every lookup is an in-memory map, so the main thread never waits.
     */
    public final class Joins implements Listener {
        @EventHandler(priority = EventPriority.LOWEST)
        public void guard(PlayerJoinEvent event) {
            Player player = event.getPlayer();
            JavaAccessGuard.check(probe(), player.getUniqueId(), Bukkit.getMinecraftVersion()).ifPresent(message -> {
                    event.joinMessage(null);
                    player.kick(Component.text(message));
                });
        }

        @EventHandler(priority = EventPriority.MONITOR)
        public void restartPrompt(PlayerJoinEvent event) {
            BedrockState current = state;
            if (current == null || current.pending().isEmpty()) return;
            Player player = event.getPlayer();
            if (!player.isOnline() || !player.hasPermission(ADMIN_PERMISSION)) return;
            List<String> versions = runningBedrockVersions();
            current.pending().forEach(entry -> RestartPrompt.messages(entry, versions).forEach(player::sendMessage));
        }
    }
}
