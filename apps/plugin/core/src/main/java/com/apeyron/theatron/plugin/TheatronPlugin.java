package com.apeyron.theatron.plugin;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.plugin.extensions.install.DistributionOutcome;
import com.apeyron.theatron.plugin.extensions.install.ExtensionInstaller;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.function.Function;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.plugin.link.Frames;
import com.apeyron.theatron.plugin.link.GatewayContract;
import com.apeyron.theatron.plugin.link.HttpServerTokenRenewer;
import com.apeyron.theatron.plugin.link.LinkClient;
import com.apeyron.theatron.plugin.link.LinkConfig;
import com.apeyron.theatron.plugin.link.ServerCredential;
import com.apeyron.theatron.plugin.link.ServerSnapshot;
import com.apeyron.theatron.plugin.link.TheatronHttp;
import com.apeyron.theatron.plugin.module.ModuleManager;
import com.apeyron.theatron.plugin.provisioning.Provisioner;
import com.apeyron.theatron.plugin.resourcepack.ResourcePackRuntimeCoordinator;
import com.apeyron.theatron.plugin.update.SelfUpdater;
import com.apeyron.theatron.plugin.runtime.InstallationEnrollmentAttempt;
import com.apeyron.theatron.plugin.runtime.InstallationEnrollmentClient;
import com.apeyron.theatron.plugin.runtime.InstallationIdentity;
import com.apeyron.theatron.plugin.runtime.InstallationIdentityStore;
import com.apeyron.theatron.plugin.runtime.InstallationLifecycleCoordinator;
import com.apeyron.theatron.plugin.runtime.InstallationTransitionJournal;
import com.apeyron.theatron.plugin.runtime.RuntimeActivationCoordinator;
import com.apeyron.theatron.plugin.runtime.MainThreadRuntimeAtomicTransition;
import com.apeyron.theatron.plugin.runtime.RuntimeAtomicTransition;
import com.apeyron.theatron.plugin.runtime.RuntimeIoExecutor;
import com.apeyron.theatron.plugin.runtime.ProtectedRuntimeSession;
import com.apeyron.theatron.plugin.runtime.RuntimeSnapshotReader;
import com.apeyron.theatron.plugin.runtime.RuntimeStore;
import com.apeyron.theatron.plugin.runtime.RuntimeDistributionCoordinator;
import com.apeyron.theatron.plugin.ui.Branding;
import com.apeyron.theatron.plugin.ui.ExtensionRestartNotice;
import com.apeyron.theatron.plugin.ui.LinkFeedback;
import com.apeyron.theatron.plugin.ui.PluginStatusView;
import com.google.gson.JsonObject;
import com.mojang.brigadier.Command;
import com.mojang.brigadier.arguments.StringArgumentType;
import io.papermc.paper.command.brigadier.Commands;
import io.papermc.paper.plugin.lifecycle.event.types.LifecycleEvents;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.event.ClickEvent;
import net.kyori.adventure.text.event.HoverEvent;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextDecoration;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;
import org.bukkit.plugin.java.JavaPlugin;

import java.io.File;
import java.io.IOException;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.concurrent.Executors;

public final class TheatronPlugin extends JavaPlugin {

    /** The permission `/theatron link` and `/theatron unlink` require. */
    private static final String ADMIN_PERMISSION = "theatron.admin";

    private ServerSnapshot snapshot;
    private volatile LinkClient link;
    /**
     * Reports the outcome of {@code /theatron link} to whoever ran it — the piece that lets the
     * command say "connected" instead of "go and poll status". One instance for the plugin's
     * life, re-registered as the {@link LinkClient.StateListener} on every {@link #newLinkClient}
     * (a relink replaces the client wholesale; a listener on the dead one reports nothing).
     */
    private LinkFeedback linkFeedback;
    /**
     * Shared across relinks: `LinkClient` publishes the server token here, so replacing the
     * link client must not replace this.
     */
    private ServerCredential credential;
    /** Applies the `population` module in game (ADR-0014). Main-thread only, like the world. */
    /** Applies the server's saved game rules to the main world. Main-thread only. */
    /** Runtime dialogue tree sessions opened by NPC interaction actions. Main-thread only. */
    /** Keeps the plugin's own jar current — stages a newer build for the next restart (sprint 20, ADR-0039). */
    private SelfUpdater selfUpdater;
    /** Auto-provisions + updates the pinned dependency providers the engine serves on the link (sprint 20). */
    private Provisioner provisioner;
    private ModuleManager modules;
    private com.apeyron.theatron.plugin.extensions.ExtensionCoordinator extensions;
    private ExtensionInstaller extensionInstaller;
    private com.apeyron.theatron.plugin.extensions.install.ColdStartAdmission coldStart;
    private final java.util.concurrent.atomic.AtomicLong runtimeConnection = new java.util.concurrent.atomic.AtomicLong();
    private org.bukkit.scheduler.BukkitTask runtimeRetryTask;
    private InstallationTransitionJournal installationJournal;
    private InstallationLifecycleCoordinator installationLifecycle;
    private RuntimeIoExecutor runtimeIo;
    private RuntimeDistributionCoordinator distribution;
    private ProtectedRuntimeSession protectedRuntime;
    private ResourcePackRuntimeCoordinator resourcePacks;
    private java.util.concurrent.ExecutorService enrollmentHttpExecutor;
    private LocalDevelopmentMode localDevelopmentMode;

    @Override
    public void onEnable() {
        BuildIdentity.assertRuntimeMinecraftVersion(getServer().getMinecraftVersion());
        saveDefaultConfig();

        snapshot = new ServerSnapshot(this);
        snapshot.start();

        // Auto-provisioning is now LINK-DRIVEN (sprint 20, ADR-0037 amendment / ADR-0039): the engine
        // serves the pinned dependency providers for this server's plugin × Minecraft on link.ready,
        // and the Provisioner fetches them through the server-token-guarded private mirror. Nothing is
        // downloaded at boot from the bundled provisioning.yml any more — that file is demoted to the
        // OFFLINE DECLARATION of what a build expects. Constructed below once the credential exists.

        // The protected Active Deployment is the sole runtime authority at startup.

        LinkConfig config = LinkConfig.from(getConfig());
        localDevelopmentMode = LocalDevelopmentMode.from(getConfig());
        if (localDevelopmentMode.enabled()) {
            getLogger().warning("[Theatron] LOCAL DEVELOPMENT mode — the checkout's kernel and modules run as built; providers come from its dependencies.yml");
        }
        credential = new ServerCredential();
        installationJournal = new InstallationTransitionJournal(getDataFolder().toPath());
        installationJournal.active().ifPresent(identity -> credential.set(identity.serverToken()));
        runtimeIo = new RuntimeIoExecutor("theatron-runtime-io", 16);
        resourcePacks = new ResourcePackRuntimeCoordinator(this, BuildIdentity.target());
        enrollmentHttpExecutor = Executors.newCachedThreadPool(task -> {
            Thread thread = new Thread(task, "theatron-enrollment-http");
            thread.setDaemon(true);
            return thread;
        });

        // Self-update + link-driven provisioning (sprint 20, ADR-0039). Built before the link starts
        // so a fast link.ready cannot arrive before there is something to consume its pluginUpdate /
        // dependencies fields. `getFile()` is the running jar — the staged update takes its exact name.
        selfUpdater = new SelfUpdater(this, getComponentLogger(), getFile());
        getServer().getPluginManager().registerEvents(selfUpdater, this);
        provisioner = new Provisioner(
            this, getComponentLogger(),
            () -> LinkConfig.from(getConfig()).engineUrl(),
            credential,
            this::installationProofSigner);
        // Before any provider starts: Paper enables every plugin before ServerLoadEvent, which is
        // where Geyser starts listening (ADR-0147 §7). The ledger was read by the constructor.
        provisioner.applyProviderSeeds();
        distribution = new RuntimeDistributionCoordinator(this::onUpdateNotice, notice -> protectedRuntime.accept(notice),
            notice -> {
                getLogger().info("[Theatron] Publication is waiting for a server restart; delivery resumes automatically after linking.");
                LinkClient current = link;
                if (current != null) current.send(Frames.deploymentDeferred(notice.deliveryId(), notice.runtimeSnapshotContentHash()));
            }, notice -> {
                LinkClient current = link;
                if (current != null) current.send(Frames.deploymentFailed(notice.deliveryId(), notice.runtimeSnapshotContentHash(),
                    "runtime-provisioning-failed", "Module installation failed. Check server status and retry delivery."));
            });
        Provisioner.applyStagedModules(this);

        // The link-outcome reporter. Built before the client so it can be its state listener.
        // The suppliers read the CURRENT link/capabilities on each call, so the success block
        // stays correct across a relink that replaces the client.
        linkFeedback = new LinkFeedback(
            this,
            getComponentLogger(),
            () -> link.engineUrl(),
            () -> "module-managed",
            () -> "module-managed");

        link = newLinkClient(config);

        modules = new ModuleManager(this, frame -> {
            LinkClient current = this.link;
            if (current != null && current.state() == LinkClient.State.LINKED) current.send(frame);
        }, (key, frames, delivery) -> {
            LinkClient current = this.link;
            if (current != null && current.state() == LinkClient.State.LINKED) {
                return current.sendMapBatch(key, frames, delivery);
            }
            return false;
        });
        modules.managedProviders(provisioner.managedProvidersView());
        extensions = new com.apeyron.theatron.plugin.extensions.ExtensionCoordinator(this, modules, BuildIdentity.target(), BuildIdentity.javaRelease());
        // Local-first cold start (ADR-0121): the verified deployment may admit the last admitted code set.
        coldStart = new com.apeyron.theatron.plugin.extensions.install.ColdStartAdmission(this, extensions,
            getDataFolder().toPath().resolve("runtime"), installationJournal::active,
            BuildIdentity.target(), BuildIdentity.javaRelease(), this::linkConnecting);
        extensionInstaller = new ExtensionInstaller(this, extensions,
            () -> LinkConfig.from(getConfig()).engineUrl(), installationJournal::active,
            localDevelopmentMode::enabled,
            (owner, notice) -> onUpdateNotice(owner, notice, () -> {}),
            BuildIdentity.target(), BuildIdentity.javaRelease(), coldStart);
        getServer().getPluginManager().registerEvents(
            new ExtensionRestartNotice(extensionInstaller::restartPending, ADMIN_PERMISSION), this);
        protectedRuntime = new ProtectedRuntimeSession(getDataFolder().toPath().resolve("runtime"), runtimeIo,
            installationJournal::active, () -> LinkConfig.from(getConfig()).engineUrl(), credential::get,
            () -> getConfig().getString("product-root-public-key", ""), TheatronHttp.newClient(enrollmentHttpExecutor),
            this::runtimeCoordinator, this::sendRuntimeFrame, getLogger(), coldStart);
        runtimeRetryTask = getServer().getScheduler().runTaskTimer(this, protectedRuntime::retry, 100, 100);
        installationLifecycle = new InstallationLifecycleCoordinator(
            installationJournal,
            runtimeIo,
            new InstallationLifecycleCoordinator.EnrollmentGateway() {
                @Override
                public InstallationEnrollmentAttempt prepare(String token) throws Exception {
                    return InstallationEnrollmentClient.prepare(token);
                }

                @Override
                public InstallationIdentity enroll(InstallationEnrollmentAttempt attempt) throws Exception {
                    return new InstallationEnrollmentClient(TheatronHttp.newClient(enrollmentHttpExecutor))
                        .enroll(LinkConfig.from(getConfig()).engineUrl(), attempt);
                }
            },
            installationRuntimePort(),
            (retry, delayTicks) -> getServer().getScheduler().runTaskLater(
                this, retry, delayTicks),
            () -> installationCallbacks(getServer().getConsoleSender()));
        registerCommands();

        // Paper enables feature providers after the kernel because the kernel manifest deliberately
        // has no feature dependencies. Load Runtime Modules on the next server tick, when every
        // provider plugin has completed onEnable and its API classloader is safe to delegate to.
        getServer().getScheduler().runTask(this, () -> {
            modules.loadAll(() -> {
                try { resumeInstallationStateOnBoot(); }
                finally { extensions.startLocal(); }
            });
        });

        getLogger().info("Theatron enabled (link protocol v" + GatewayContract.PROTOCOL_VERSION + ").");
    }

    private void showLinkInstructions() {
        var out = getComponentLogger();
        out.warn(Component.empty());
        Branding.consoleBanner().forEach(out::warn);
        out.warn(Component.empty());
        out.warn(Branding.warn("Installed, but not linked yet."));
        out.warn(Branding.step(1, "Create this server in your Theatron dashboard"));
        out.warn(Branding.step(2, "Copy the link token it gives you"));
        out.warn(Branding.step(3, "Run:  /theatron link <link-token>"));
        out.warn(Component.empty());
    }

    @Override
    public void onDisable() {
        if (runtimeRetryTask != null) runtimeRetryTask.cancel();
        if (protectedRuntime != null) protectedRuntime.close();
        if (extensionInstaller != null) extensionInstaller.close();
        if (extensions != null) extensions.close();
        if (distribution != null) distribution.close();
        if (resourcePacks != null) resourcePacks.close();
        if (modules != null) modules.close();
        if (link != null) link.stop();
        if (selfUpdater != null) selfUpdater.shutdown();
        if (provisioner != null) provisioner.shutdown();
        if (installationLifecycle != null) installationLifecycle.close();
        if (runtimeIo != null) runtimeIo.close();
        if (enrollmentHttpExecutor != null) enrollmentHttpExecutor.shutdownNow();
        if (snapshot != null) snapshot.stop();
        getLogger().info("Theatron disabled.");
    }

    /**
     * Commands are registered through the lifecycle manager, not {@code onEnable}
     * directly — the COMMANDS event is the one point at which the Brigadier dispatcher is
     * writable.
     */
    private void registerCommands() {
        getLifecycleManager().registerEventHandler(LifecycleEvents.COMMANDS, event -> {
            final Commands commands = event.registrar();
            var rootCommand = Commands.literal("theatron")
                    .executes(ctx -> {
                        ctx.getSource().getSender().sendMessage(Branding.bannerLine()
                            .append(Component.text("  v" + getPluginMeta().getVersion(),
                                NamedTextColor.GRAY)));
                        return Command.SINGLE_SUCCESS;
                    })
                    .then(Commands.literal("status").executes(ctx -> {
                        for (Component line : statusLines()) {
                            ctx.getSource().getSender().sendMessage(line);
                        }
                        return Command.SINGLE_SUCCESS;
                    }))
                    .then(Commands.literal("reload")
                        .requires(source -> source.getSender().hasPermission(ADMIN_PERMISSION))
                        .executes(ctx -> {
                            var sender = ctx.getSource().getSender();
                            Set<String> before = modules == null ? Set.of() : modules.enabledIds();
                            if (modules != null) modules.loadAll();
                            Set<String> after = modules == null ? Set.of() : modules.enabledIds();
                            var added = new TreeSet<>(after);
                            added.removeAll(before);
                            sender.sendMessage(Component.text(added.isEmpty()
                                ? "No new modules to load."
                                : "Loaded modules: " + String.join(", ", added),
                                added.isEmpty() ? NamedTextColor.YELLOW : NamedTextColor.GREEN));
                            Bukkit.getOnlinePlayers().forEach(org.bukkit.entity.Player::updateCommands);
                            return Command.SINGLE_SUCCESS;
                        }))
                    .then(com.apeyron.theatron.plugin.extensions.ExtensionsCommand.node(() -> extensions, ADMIN_PERMISSION))
                    // `link` and `unlink` are OPERATOR commands and gated accordingly.
                    .then(Commands.literal("link")
                        .requires(source -> source.getSender().hasPermission(ADMIN_PERMISSION))
                        .then(Commands.argument("link-token", StringArgumentType.greedyString())
                            .executes(ctx -> {
                                linkWith(ctx.getSource().getSender(),
                                    StringArgumentType.getString(ctx, "link-token"));
                                return Command.SINGLE_SUCCESS;
                            })))
                    .then(Commands.literal("unlink")
                        .requires(source -> source.getSender().hasPermission(ADMIN_PERMISSION))
                        .executes(ctx -> {
                            unlink(ctx.getSource().getSender());
                            return Command.SINGLE_SUCCESS;
                        }))
                    // `version` — installed vs available vs staged (sprint 20, ADR-0039). Informational,
                    // so NOT admin-gated. There is deliberately no `/theatron update`: with auto-update
                    // the default, turning it on is the apply path.
                    .then(Commands.literal("version").executes(ctx -> {
                        versionInfo(ctx.getSource().getSender());
                        return Command.SINGLE_SUCCESS;
                    }))
                    // `autoupdate on|off` — the opt-out. Admin-gated: it changes what this server does
                    // to its own jar. `on` makes the NEXT resolution (a push or reconnect) stage.
                    .then(Commands.literal("autoupdate")
                        .requires(source -> source.getSender().hasPermission(ADMIN_PERMISSION))
                        .then(Commands.literal("on").executes(ctx -> {
                            setAutoUpdate(ctx.getSource().getSender(), true);
                            return Command.SINGLE_SUCCESS;
                        }))
                        .then(Commands.literal("off").executes(ctx -> {
                            setAutoUpdate(ctx.getSource().getSender(), false);
                            return Command.SINGLE_SUCCESS;
                        })))
                    .then(Commands.argument("module-command", StringArgumentType.greedyString())
                        .suggests((ctx, builder) -> {
                            return modules == null ? builder.buildFuture()
                                : modules.suggestCommand(ctx.getSource(), builder);
                        })
                        .executes(ctx -> modules == null ? 0 : modules.executeCommand(
                            StringArgumentType.getString(ctx, "module-command"), ctx.getSource())))
                    ;
            if (modules != null) {
                modules.commandContributions().forEach(rootCommand::then);
            }
            commands.register(rootCommand.build(), "Theatron root command");
        });
    }

    private LinkClient newLinkClient(LinkConfig config) {
        java.util.concurrent.atomic.AtomicLong generation =
            new java.util.concurrent.atomic.AtomicLong(provisioner.beginConnection());
        java.util.concurrent.atomic.AtomicLong distributionGeneration =
            new java.util.concurrent.atomic.AtomicLong(distribution.resume());
        LinkClient client = new LinkClient(
            getLogger(),
            config,
            snapshot,
            credential,
            () -> getPluginMeta().getVersion(),
            Bukkit::getMinecraftVersion,
            Bukkit::getName,
            localDevelopmentMode::enabled,
            this::moduleHealthSnapshot,
            this::installationProofSigner,
            // Frames the link itself does not handle land here. This is the ONLY place in
            // the plugin where something the engine said reaches the world.
            (type, payload) -> {
                long owner = generation.get();
                if (provisioner.ownsConnection(owner)) distribution.fromLink(distributionGeneration.get(), () -> onEngineFrame(owner, type, payload));
            },
            // Re-registered on every relink: linkWith/unlink build a fresh client, and a
            // listener attached to the retired one would never fire again.
            (state, error, serverName) -> {
                if (state == LinkClient.State.LINKED) {
                    generation.set(provisioner.beginConnection());
                    runtimeConnection.set(generation.get());
                    distributionGeneration.set(distribution.resume());
                } else {
                    distribution.suspend();
                    provisioner.clearConnection(generation.get());
                    if (extensionInstaller != null) extensionInstaller.disconnected(generation.get());
                }
                linkFeedback.onState(state, error, serverName);
            },
            new HttpServerTokenRenewer(
                getLogger(),
                TheatronHttp.newClient(enrollmentHttpExecutor),
                () -> LinkConfig.from(getConfig()).engineUrl(),
                this::installationProofSigner,
                installationJournal::replaceActiveServerToken)
        );
        // Close 4003 on this client is the Engine's refusal of the server: code admitted from local state stops (ADR-0121).
        client.onServerDeactivated(() -> {
            var admission = coldStart;
            if (admission != null) admission.installationRefused();
        });
        return client;
    }

    private Frames.ModuleHealth moduleHealthSnapshot() {
        return new Frames.ModuleHealth(
            provisioner.planHash(),
            provisioner.desiredModuleCount(),
            modules.enabledIds(),
            modules.failedReasons(),
            modules.quarantinedReasons(),
            provisioner.providerHealth(),
            modules.healthReports());
    }

    private Optional<com.apeyron.theatron.plugin.runtime.InstallationProofSigner> installationProofSigner() {
        return installationJournal.active().map(InstallationIdentityStore::proofSigner);
    }

    // ---- engine → world -------------------------------------------------------

    /**
     * A frame from the engine, <b>on a network thread</b>.
     *
     * <p>The kernel only handles lifecycle frames here; product frames are routed to their
     * owning module, which is responsible for its explicit main-thread hop.
     */
    private void onEngineFrame(long generation, String type, JsonObject payload) {
        switch (type) {
            // The additive update notice rides link.ready AND the plugin.update push (sprint 20,
            // ADR-0039) — same payload shape, same handler.
            case GatewayContract.READY -> {
                extensionInstaller.linked(generation, payload.get("sessionId").getAsString());
                JsonObject deployment = payload.has("deployment") && payload.get("deployment").isJsonObject()
                    ? payload.getAsJsonObject("deployment") : null;
                distribution.accept(payload, deployment == null ? null : Frames.deploymentAvailable(deployment));
                if (modules != null) modules.dispatch(type, payload);
            }
            case GatewayContract.PLUGIN_UPDATE -> distribution.accept(payload, null);
            case GatewayContract.DEPLOYMENT_AVAILABLE -> distribution.accept(payload, Frames.deploymentAvailable(payload));
            default -> {
                if (modules != null) modules.dispatch(type, payload);
                else getLogger().fine("[Theatron] No handler for frame type: " + type);
            }
        }
    }

    /**
     * The engine's resolved update notice, from link.ready or the plugin.update push (sprint 20,
     * ADR-0039). The jar goes to the {@link SelfUpdater} (stage if auto-update is on, else notify);
     * the dependency pins go to the {@link Provisioner} (always automatic, link-gated). In local
     * development the checkout's kernel and modules run as built, so only the pins are provisioned.
     * Both hop to
     * their own async workers — nothing here touches the main thread or blocks the network callback.
     */
    private void onUpdateNotice(JsonObject payload, java.util.function.Consumer<RuntimeDistributionCoordinator.Readiness> completion) {
        onUpdateNotice(runtimeConnection.get(), payload, () -> {}).whenComplete((outcome, error) ->
            completion.accept(error != null || outcome == DistributionOutcome.BLOCKED
                ? RuntimeDistributionCoordinator.Readiness.FAILED
                : outcome == DistributionOutcome.READY ? RuntimeDistributionCoordinator.Readiness.READY
                : RuntimeDistributionCoordinator.Readiness.RESTART_REQUIRED));
    }

    private CompletableFuture<DistributionOutcome> onUpdateNotice(long generation, JsonObject payload, Runnable afterRuntimeReady) {
        var result = new CompletableFuture<DistributionOutcome>();
        if (!provisioner.ownsConnection(generation)) return CompletableFuture.completedFuture(DistributionOutcome.BLOCKED);
        final Frames.PluginUpdate update;
        final Frames.ModulePlan modulePlan;
        final java.util.List<Frames.Dependency> dependencies;
        final java.util.List<Frames.ModuleRelease> releases;
        try {
            update = Frames.pluginUpdate(payload);
            modulePlan = Frames.modulePlan(payload);
            dependencies = Frames.dependencies(payload);
            releases = Frames.modules(payload);
        } catch (RuntimeException invalid) {
            getLogger().warning("[Theatron] Ignoring a malformed distribution notice.");
            return CompletableFuture.failedFuture(invalid);
        }
        provisioner.observePlan(generation, modulePlan);
        if (modulePlan != null && !modulePlan.ready()) {
            getLogger().warning("[Theatron] Module plan rejected: " + modulePlan.message());
            linkFeedback.completeInstallation(link.serverName(), provisioner.installationState(), provisioner.providerResolutions());
            return CompletableFuture.completedFuture(DistributionOutcome.BLOCKED);
        }
        Provisioner.Scope scope = Provisioner.Scope.of(payload, localDevelopmentMode.enabled());
        if (localDevelopmentMode.enabled()) {
            // The checkout brings its own kernel and modules; the engine serves only its provider pins.
            provision(generation, dependencies, List.of(), scope,
                success -> CompletableFuture.completedFuture(null), result, afterRuntimeReady);
            return result;
        }
        selfUpdater.onUpdate(update, kernelReady -> {
            if (!provisioner.ownsConnection(generation) || !kernelReady) {
                result.complete(DistributionOutcome.BLOCKED);
                if (provisioner.ownsConnection(generation)) linkFeedback.completeInstallation(link.serverName(), "failed", List.of());
                return;
            }
            provision(generation, dependencies, releases, scope,
                success -> selfUpdater.completeCoordinatedUpdate(update, success), result, afterRuntimeReady);
        });
        return result;
    }

    /**
     * Provision one notice's artifacts, settle the kernel, then report: READY runs
     * {@code afterRuntimeReady}, and every settled outcome answers the link with the installation state.
     */
    private void provision(
        long generation,
        List<Frames.Dependency> dependencies,
        List<Frames.ModuleRelease> releases,
        Provisioner.Scope scope,
        Function<Boolean, CompletionStage<?>> settleKernel,
        CompletableFuture<DistributionOutcome> result,
        Runnable afterRuntimeReady
    ) {
        provisioner.provisionFromLink(
            generation, dependencies, releases, scope, modules::enabledIds,
            modules::hotUnloadableIds, modules::refreshProviderEvidence, modules::loadAll,
            () -> modules.enabledIds().size(), modules::failedReasons, modules::providerScopedFailureIds,
            success -> {
                if (!provisioner.ownsConnection(generation)) { result.complete(DistributionOutcome.BLOCKED); return; }
                settleKernel.apply(success).whenComplete((ignored, error) -> {
                    if (!provisioner.ownsConnection(generation)) { result.complete(DistributionOutcome.BLOCKED); return; }
                    DistributionOutcome outcome = !success || error != null ? DistributionOutcome.BLOCKED
                        : runtimeDistributionReady() ? DistributionOutcome.READY : DistributionOutcome.RESTART_REQUIRED;
                    result.complete(outcome);
                    if (outcome == DistributionOutcome.READY) afterRuntimeReady.run();
                    linkFeedback.completeInstallation(link.serverName(), provisioner.installationState(), provisioner.providerResolutions());
                });
            });
    }

    private boolean runtimeDistributionReady() {
        return protectedRuntimeEligible(localDevelopmentMode.enabled(), provisioner.installationState(), selfUpdater.stagedVersion() != null);
    }

    static boolean protectedRuntimeEligible(boolean localDevelopment, String installationState, boolean kernelStaged) {
        // A local checkout runs its own kernel; only provider jars awaiting a restart hold it back.
        if (localDevelopment) return !"restart-required".equals(installationState);
        return !kernelStaged && switch (installationState) {
            case "ready", "ready-with-advisories", "degraded" -> true;
            default -> false;
        };
    }

    private void sendRuntimeFrame(String frame) {
        LinkClient current = link;
        if (current != null && current.state() == LinkClient.State.LINKED) current.send(frame);
    }

    private RuntimeActivationCoordinator runtimeCoordinator(RuntimeStore store, java.util.function.BooleanSupplier owner) {
        return new RuntimeActivationCoordinator(
            store,
            new RuntimeSnapshotReader(BuildIdentity.target()),
            modules.runtimeMaterializers(),
            java.util.List.of(resourcePacks.activationAdapter()),
            runtimeAtomicTransition().owned(owner),
            this::sendRuntimeFrame).logFailuresTo(getLogger());
    }

    /**
     * `/theatron link <link-token>` — create a local Installation Identity for the logical
     * Server selected in Studio.
     */
    private void linkWith(org.bukkit.command.CommandSender sender, String rawToken) {
        String token = rawToken.trim();
        if (token.isEmpty()) {
            sender.sendMessage(Branding.fail("Usage: /theatron link <link-token>"));
            return;
        }

        sender.sendMessage(Branding.hint("Contatto Theatron per collegare questo server..."));
        installationLifecycle.link(token, installationCallbacks(sender));
    }

    private InstallationLifecycleCoordinator.Callbacks installationCallbacks(
        org.bukkit.command.CommandSender sender
    ) {
        return new InstallationLifecycleCoordinator.Callbacks() {
            @Override
            public void linked(InstallationIdentity identity) throws Exception {
                runOnMainThread(() -> finishLink(sender, identity));
            }

            @Override
            public void unlinked() throws Exception {
                runOnMainThread(() -> finishUnlink(sender));
            }

            @Override
            public void failed(String message) {
                runOnMainThreadSafely(() -> sender.sendMessage(Branding.fail(message)));
                getLogger().warning("[Theatron] " + message);
            }
        };
    }

    private InstallationLifecycleCoordinator.RuntimePort installationRuntimePort() {
        return new InstallationLifecycleCoordinator.RuntimePort() {
            @Override
            public void stopLink() throws Exception {
                var idle = distribution.suspend();
                protectedRuntime.cancelPending();
                runOnMainThread(() -> {
                    if (link != null) link.stop();
                });
                idle.get(30, java.util.concurrent.TimeUnit.SECONDS);
            }

            @Override
            public void clearRuntime() throws Exception {
                // Runs on runtimeIo during a first link or an unlink; the extension host is main-thread-owned.
                runOnMainThread(extensionInstaller::unlink);
                protectedRuntime.clear();
            }

            @Override
            public void resumeActiveIdentity(Optional<InstallationIdentity> identity) throws Exception {
                runOnMainThread(() -> resumeActiveIdentityLink(identity));
            }

            @Override
            public void bootReady(Optional<InstallationIdentity> identity) throws Exception {
                runOnMainThread(() -> {
                    protectedRuntime.restoreActive();
                    startLink();
                    if (link.state() == LinkClient.State.NOT_CONFIGURED) showLinkInstructions();
                });
            }

            @Override
            public void corruptState(IOException error) {
                reportCorruptInstallationState(error);
            }
        };
    }

    /** Starts the link and, with it, the cold-start wait for the Engine's answer (ADR-0121). */
    private void startLink() {
        if (coldStart != null) coldStart.linkStarting();
        link.start();
    }

    /** The link is still trying to reach the Engine: a cold start keeps waiting for its answer, within its bound. */
    private boolean linkConnecting() {
        LinkClient current = link;
        if (current == null) return false;
        LinkClient.State state = current.state();
        return state == LinkClient.State.CONNECTING || state == LinkClient.State.RETRYING;
    }

    private void resumeActiveIdentityLink(Optional<InstallationIdentity> identity) {
        identity.ifPresentOrElse(
            active -> credential.set(active.serverToken()),
            credential::clear);
        if (link != null) link.stop();
        link = newLinkClient(LinkConfig.from(getConfig()));
        startLink();
    }

    private void finishLink(org.bukkit.command.CommandSender sender, InstallationIdentity identity) {
        credential.set(identity.serverToken());
        getConfig().set("engine-url", LinkConfig.from(getConfig()).engineUrl());
        saveConfig();

        // A fresh client rather than a mutated one: LinkClient owns its executors and its
        // backoff state, and reusing it would carry the old attempt counter and possibly a
        // scheduled retry into the new credential's first connection.
        if (link != null) link.stop();

        // Greet in Theatron's voice, then ARM the outcome reporter before the link starts —
        // the handshake can complete in well under a tick, so nothing may land before there
        // is a listener for it. The green "connected" (or the named failure) arrives async.
        Branding.chatBanner().forEach(sender::sendMessage);
        sender.sendMessage(Branding.hint(
            "Server collegato, contatto " + LinkConfig.from(getConfig()).engineUrl()));
        if (sender instanceof Player player) {
            linkFeedback.armFor(player.getUniqueId());
        } else {
            linkFeedback.armForConsole();
        }

        link = newLinkClient(LinkConfig.from(getConfig()));
        startLink();

        sender.sendMessage(Component.text(
            "Server collegato. Connessione a Theatron…", NamedTextColor.AQUA));
        sender.sendMessage(Component.text(
            "Run /theatron status in a few seconds to check.", NamedTextColor.GRAY));

        if (sender instanceof Player) {
            sender.sendMessage(Branding.hint("Questo server ora usa una Installation Identity locale."));
        }
        getLogger().info("[Theatron] Installation Identity saved via /theatron link.");
    }

    private void finishUnlink(org.bukkit.command.CommandSender sender) {
        credential.clear();
        link = newLinkClient(LinkConfig.from(getConfig()));
        sender.sendMessage(Branding.hint("Unlinked. This server no longer talks to Theatron."));
        sender.sendMessage(Branding.hint(
            "Nothing was deleted in your dashboard. Re-link from Studio if this machine should connect again."));
        getLogger().info("[Theatron] Unlinked by " + sender.getName() + ".");
    }

    /**
     * `/theatron unlink` — forget the key and stop.
     *
     * <p>It does NOT delete anything in the dashboard: the server row, its scenarios and
     * its players are the tenant's, and a command typed on a game server must not be able
     * to destroy them. This is "this machine stops being that server", nothing more.
     */
    private void unlink(org.bukkit.command.CommandSender sender) {
        if (link != null) link.stop();
        // A prior /theatron link may still be armed with a 20s "still connecting" timeout;
        // unlink is a deliberate stop, so that outcome must not fire after it.
        linkFeedback.cancel();
        sender.sendMessage(Branding.hint("Scollegamento e rimozione del runtime locale..."));
        installationLifecycle.unlink(installationCallbacks(sender));
    }

    private void resumeInstallationStateOnBoot() {
        installationLifecycle.recover();
    }

    private void reportCorruptInstallationState(IOException error) {
        if (link != null) link.stop();
        getLogger().severe("[Theatron] Stato installazione pendente non leggibile; "
            + "connessione arrestata per sicurezza: " + error.getMessage());
    }

    /**
     * The in-game answer to "is this thing working?".
     *
     * <p>It names the failure and what to do about it, not just a state word. An operator
     * reading {@code DISCONNECTED} has learned nothing they could not see; one reading
     * "the engine rejected this server's credential — re-link it in the dashboard" has
     * learned everything.
     */
    private java.util.List<Component> statusLines() {
        return PluginStatusView.render(
            getPluginMeta().getVersion(), link, modules, provisioner, resourcePacks,
            coldStart == null ? null : coldStart.statusLine());
    }

    /**
     * `/theatron version` — installed vs available vs staged (sprint 20, ADR-0039). Reads the
     * updater's CACHED resolution, so it answers instantly and never touches the network.
     */
    private void versionInfo(org.bukkit.command.CommandSender sender) {
        sender.sendMessage(Branding.bannerLine().append(Component.text(
            "  v" + selfUpdater.installedVersion(), NamedTextColor.GRAY)));
        String available = selfUpdater.availableVersion();
        String staged = selfUpdater.stagedVersion();
        sender.sendMessage(Component.text("  Installed: ", NamedTextColor.GRAY)
            .append(Component.text(selfUpdater.installedVersion(), NamedTextColor.WHITE)));
        sender.sendMessage(Component.text("  Available: ", NamedTextColor.GRAY)
            .append(Component.text(available == null ? "up to date" : available
                + (selfUpdater.isMandatory() ? " (required)" : ""),
                available == null ? NamedTextColor.GREEN : NamedTextColor.YELLOW)));
        if (staged != null) {
            sender.sendMessage(Component.text("  Staged:    ", NamedTextColor.GRAY)
                .append(Component.text(staged + " — restart to apply", Branding.LIME)));
        } else if (available != null && !selfUpdater.isAutoUpdate()) {
            sender.sendMessage(Branding.hint(
                "Auto-update is off. Run /theatron autoupdate on to stage it, then restart."));
        }
    }

    /** `/theatron autoupdate on|off` — the opt-out (sprint 20, ADR-0039). Persists to config. */
    private void setAutoUpdate(org.bukkit.command.CommandSender sender, boolean on) {
        selfUpdater.setAutoUpdate(on);
        if (on) {
            sender.sendMessage(Branding.ok("Auto-update is ON. The newest compatible build will be "
                + "staged automatically; restart to apply it."));
        } else {
            sender.sendMessage(Branding.hint("Auto-update is OFF. Theatron will only notify you of a "
                + "newer build — /theatron version shows it. Nothing is staged."));
        }
    }

    private RuntimeAtomicTransition runtimeAtomicTransition() {
        return new MainThreadRuntimeAtomicTransition(mainThread());
    }

    private void runOnMainThread(Runnable task) throws Exception {
        com.apeyron.theatron.api.MainThreadCall.run(mainThread(), task::run);
    }

    private void runOnMainThreadSafely(Runnable task) {
        try {
            runOnMainThread(task);
        } catch (Exception error) {
            getLogger().warning("[Theatron] Main-thread callback non eseguito: " + error.getMessage());
        }
    }

    private MainThread mainThread() {
        return new MainThread() {
            @Override public void execute(Runnable task) {
                if (Bukkit.isPrimaryThread()) task.run();
                else Bukkit.getScheduler().runTask(TheatronPlugin.this, task);
            }
            @Override public Registration later(long delayTicks, Runnable task) {
                throw new UnsupportedOperationException("runtime transition does not schedule delayed work");
            }
            @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
                throw new UnsupportedOperationException("runtime transition does not schedule repeating work");
            }
        };
    }

}
