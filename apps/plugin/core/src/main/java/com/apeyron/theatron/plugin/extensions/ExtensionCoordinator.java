package com.apeyron.theatron.plugin.extensions;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.audience.AudienceExtensionContract;
import com.apeyron.theatron.api.extensions.ExtensionRuntimeService;
import com.apeyron.theatron.api.flow.FlowExtensionContract;
import com.apeyron.theatron.api.flow.BlockEventsExtensionContract;
import com.apeyron.theatron.api.story.StoryExtensionContract;
import com.apeyron.theatron.extensions.host.*;
import com.apeyron.theatron.extensions.host.lifecycle.*;
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest;
import com.apeyron.theatron.extensions.sdk.host.RuntimeGeneration;
import com.apeyron.theatron.extensions.sdk.runtime.ContractKey;
import com.apeyron.theatron.plugin.extensions.local.LocalExtensionFolder;
import com.apeyron.theatron.plugin.extensions.local.LocalRefusal;
import com.apeyron.theatron.plugin.extensions.local.LocalScan;
import com.apeyron.theatron.plugin.module.ModuleManager;
import com.apeyron.theatron.plugin.runtime.RuntimeIoExecutor;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.logging.Level;
import java.util.function.BooleanSupplier;
import kotlin.Unit;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.server.PluginDisableEvent;
import org.bukkit.plugin.java.JavaPlugin;

/** Kernel coordination only. Modules own every gameplay operation and event source. */
public final class ExtensionCoordinator implements ExtensionRuntimeService, Listener, AutoCloseable {
    static void logDiagnostic(java.util.logging.Logger logger, RuntimeDiagnostic diagnostic) {
        // Submission is routine; graph propagation repeats the execution's original diagnostic.
        boolean debug = diagnostic.getCause() == null && (
            diagnostic.getCode().equals("effect.submitted")
            || (diagnostic.getCode().equals("graph.execution-failed") && diagnostic.getOutcomeCode() != null)
            || (diagnostic.getCode().equals("execution.action-failed")
                && "item.use-cooldown".equals(diagnostic.getOutcomeCode())));
        Level level = debug ? Level.FINE : Level.WARNING;
        if (!logger.isLoggable(level)) return;
        logger.log(level, "[Extensions] " + diagnostic.getCode() + " "
            + diagnostic.getExtensionId() + "/" + diagnostic.getEntryId() + " generation=" + diagnostic.getGeneration()
            + ": " + diagnostic.getMessage(), diagnostic.getCause());
    }

    private final JavaPlugin plugin;
    private final PaperExtensionScheduler scheduler;
    private final HostPlatform platform;
    private final ModuleBindings bindings;
    private final RuntimeIoExecutor io = new RuntimeIoExecutor("theatron-extension-admission", 2);
    private final List<Registration> registrations = new ArrayList<>();
    private final Set<CompletableFuture<RuntimeGeneration>> pending = new HashSet<>();
    private final PaperProviderLookup providers;
    private final com.apeyron.theatron.plugin.extensions.publication.ExtensionGraphMaterializer graphs;
    private final ExtensionLoggers extensionLoggers;
    private InstalledExtensions installation;
    private Map<String, String> installedHashes;
    private final java.nio.file.Path localFolder;
    // The last scan, as found: re-resolved against the first-party set whenever that changes.
    private LocalScan localFound = new LocalScan(Map.of(), List.of());
    // The local extensions that loaded, by file, and every jar the server refused.
    private LocalScan localState = localFound;
    private boolean localStarted;
    private boolean localScanComplete;
    private boolean localRepublishPending;
    private InstalledExtensions local;
    private CompletableFuture<Void> localReload;
    private CompletableFuture<Void> localRescan;
    // Bumped whenever the local set changes; a publication prepared against another epoch does not apply.
    private long localEpoch;
    // The generation the local extensions joined, and the code each joined with.
    private GenerationHost localHost;
    private Map<String, LoadedExtension> joined = Map.of();
    private Runnable republish = () -> { };
    private Runnable localChanged = () -> { };
    private GenerationHost current;
    private long requestedGeneration;
    private volatile boolean closed;
    private boolean restartRequired;
    private String restartReason;

    public ExtensionCoordinator(JavaPlugin plugin, ModuleManager modules, String target, int javaRelease) {
        this.plugin = plugin;
        this.localFolder = plugin.getDataFolder().toPath().resolve("extensions/local");
        this.scheduler = new PaperExtensionScheduler(plugin);
        this.platform = new HostPlatform(target, javaRelease);
        this.bindings = new ModuleBindings(scheduler);
        this.providers = new PaperProviderLookup(plugin.getServer().getPluginManager());
        this.extensionLoggers = new ExtensionLoggers(plugin.getLogger());
        bind(modules, FlowExtensionContract.CAPABILITY, FlowExtensionContract.VERSION);
        bind(modules, com.apeyron.theatron.api.flow.GameplayEventSink.CAPABILITY, com.apeyron.theatron.api.flow.GameplayEventSink.VERSION);
        bind(modules, BlockEventsExtensionContract.CAPABILITY, BlockEventsExtensionContract.VERSION);
        bind(modules, com.apeyron.theatron.api.region.RegionReadContract.CAPABILITY, com.apeyron.theatron.api.region.RegionReadContract.VERSION);
        bind(modules, com.apeyron.theatron.api.region.RegionEventsContract.CAPABILITY, com.apeyron.theatron.api.region.RegionEventsContract.VERSION);
        bind(modules, StoryExtensionContract.CAPABILITY, StoryExtensionContract.VERSION);
        bind(modules, com.apeyron.theatron.api.story.StoryExternalContract.CAPABILITY, com.apeyron.theatron.api.story.StoryExternalContract.VERSION);
        bind(modules, com.apeyron.theatron.api.quest.QuestReadContract.CAPABILITY, com.apeyron.theatron.api.quest.QuestReadContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.ItemReadContract.CAPABILITY, com.apeyron.theatron.api.content.ItemReadContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.ItemCooldownContract.CAPABILITY, com.apeyron.theatron.api.content.ItemCooldownContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.ItemProjectileContract.CAPABILITY, com.apeyron.theatron.api.content.ItemProjectileContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.ItemInventoryContract.CAPABILITY, com.apeyron.theatron.api.content.ItemInventoryContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.ItemContainerContract.CAPABILITY, com.apeyron.theatron.api.content.ItemContainerContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.ItemContainerReadContract.CAPABILITY, com.apeyron.theatron.api.content.ItemContainerReadContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.ItemEventsContract.CAPABILITY, com.apeyron.theatron.api.content.ItemEventsContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.ItemInteractionContract.CAPABILITY, com.apeyron.theatron.api.content.ItemInteractionContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.ItemChargeContract.CAPABILITY, com.apeyron.theatron.api.content.ItemChargeContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.ItemExperienceContract.CAPABILITY, com.apeyron.theatron.api.content.ItemExperienceContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.ItemComboContract.CAPABILITY, com.apeyron.theatron.api.content.ItemComboContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.ItemBleedContract.CAPABILITY, com.apeyron.theatron.api.content.ItemBleedContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.ItemThrustContract.CAPABILITY, com.apeyron.theatron.api.content.ItemThrustContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.ItemExplosiveContract.CAPABILITY, com.apeyron.theatron.api.content.ItemExplosiveContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.CustomBlockReadContract.CAPABILITY, com.apeyron.theatron.api.content.CustomBlockReadContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.CustomBlockEventsContract.CAPABILITY, com.apeyron.theatron.api.content.CustomBlockEventsContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.CustomBlockStateContract.CAPABILITY, com.apeyron.theatron.api.content.CustomBlockStateContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.FurnitureReadContract.CAPABILITY, com.apeyron.theatron.api.content.FurnitureReadContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.FurnitureEventsContract.CAPABILITY, com.apeyron.theatron.api.content.FurnitureEventsContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.FurnitureInteractionContract.CAPABILITY, com.apeyron.theatron.api.content.FurnitureInteractionContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.FurnitureSeatContract.CAPABILITY, com.apeyron.theatron.api.content.FurnitureSeatContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.FurnitureBedContract.CAPABILITY, com.apeyron.theatron.api.content.FurnitureBedContract.VERSION);
        bind(modules, com.apeyron.theatron.api.content.FurnitureStorageContract.CAPABILITY, com.apeyron.theatron.api.content.FurnitureStorageContract.VERSION);
        bind(modules, com.apeyron.theatron.api.quest.QuestEventsContract.CAPABILITY, com.apeyron.theatron.api.quest.QuestEventsContract.VERSION);
        bind(modules, com.apeyron.theatron.api.quest.QuestRewardContract.CAPABILITY, com.apeyron.theatron.api.quest.QuestRewardContract.VERSION);
        bind(modules, com.apeyron.theatron.api.conversation.ConversationEffectsContract.CAPABILITY, com.apeyron.theatron.api.conversation.ConversationEffectsContract.VERSION);
        bind(modules, com.apeyron.theatron.api.npc.NpcEffectsContract.CAPABILITY, com.apeyron.theatron.api.npc.NpcEffectsContract.VERSION);
        bind(modules, com.apeyron.theatron.api.gesture.GestureEffectsContract.CAPABILITY, com.apeyron.theatron.api.gesture.GestureEffectsContract.VERSION);
        bind(modules, com.apeyron.theatron.api.world.WorldEffectsContract.CAPABILITY, com.apeyron.theatron.api.world.WorldEffectsContract.VERSION);
        bind(modules, com.apeyron.theatron.api.world.WorldEntityEffectsContract.CAPABILITY, com.apeyron.theatron.api.world.WorldEntityEffectsContract.VERSION);
        bind(modules, com.apeyron.theatron.api.world.WorldLightningContract.CAPABILITY, com.apeyron.theatron.api.world.WorldLightningContract.VERSION);
        bind(modules, com.apeyron.theatron.api.world.WorldEntityStrikesContract.CAPABILITY, com.apeyron.theatron.api.world.WorldEntityStrikesContract.VERSION);
        bind(modules, com.apeyron.theatron.api.world.WorldEntityDashStrikesContract.CAPABILITY, com.apeyron.theatron.api.world.WorldEntityDashStrikesContract.VERSION);
        bind(modules, com.apeyron.theatron.api.world.WorldEntityFilteredStrikesContract.CAPABILITY, com.apeyron.theatron.api.world.WorldEntityFilteredStrikesContract.VERSION);
        bind(modules, com.apeyron.theatron.api.world.WorldEntityTargetsContract.CAPABILITY, com.apeyron.theatron.api.world.WorldEntityTargetsContract.VERSION);
        bind(modules, com.apeyron.theatron.api.world.WorldReadContract.CAPABILITY, com.apeyron.theatron.api.world.WorldReadContract.VERSION);
        bind(modules, com.apeyron.theatron.api.world.WorldBlockOperationsContract.CAPABILITY, com.apeyron.theatron.api.world.WorldBlockOperationsContract.VERSION);
        bind(modules, com.apeyron.theatron.api.player.PlayerEffectsContract.CAPABILITY, com.apeyron.theatron.api.player.PlayerEffectsContract.VERSION);
        bind(modules, com.apeyron.theatron.api.player.PlayerReadContract.CAPABILITY, com.apeyron.theatron.api.player.PlayerReadContract.VERSION);
        bind(modules, com.apeyron.theatron.api.player.PlayerHealingContract.CAPABILITY, com.apeyron.theatron.api.player.PlayerHealingContract.VERSION);
        bind(modules, com.apeyron.theatron.api.quest.QuestMutationContract.CAPABILITY, com.apeyron.theatron.api.quest.QuestMutationContract.VERSION);
        bind(modules, com.apeyron.theatron.api.story.StoryWriteContract.CAPABILITY, com.apeyron.theatron.api.story.StoryWriteContract.VERSION);
        bind(modules, AudienceExtensionContract.CAPABILITY, AudienceExtensionContract.VERSION);
        registrations.add(modules.provideCapability(ExtensionRuntimeService.CAPABILITY, this));
        graphs = new com.apeyron.theatron.plugin.extensions.publication.ExtensionGraphMaterializer(
            scheduler, scheduler, this::publicationSnapshot, this::unavailableEntries, plugin.getLogger()::warning,
            () -> localChanged.run(), () -> localEpoch);
        registrations.add(modules.runtimeMaterializers().register("extensions", graphs));
        registrations.add(modules.provideCapability(com.apeyron.theatron.api.flow.FlowInvocationContract.CAPABILITY, graphs));
        registrations.add(modules.provideCapability(com.apeyron.theatron.api.flow.RetainedFlowInvocationContract.CAPABILITY, graphs));
        plugin.getServer().getPluginManager().registerEvents(this, plugin);
    }

    /**
     * The first scan of the local folder. Called once the module load that binds the module contracts has
     * finished, so a contract is reported missing only when no module provides it.
     */
    public void startLocal() {
        scheduler.assertServerThread();
        if (!closed) reloadLocal().whenComplete((ignored, failure) -> {
            if (failure != null) plugin.getLogger().warning("[Extensions] The local extensions did not load: " + explain(failure));
        });
    }

    /** How a local reload reaches the rest of the plugin: [republish] re-applies the active publication, [changed] syncs the engine. */
    public void onLocalReload(Runnable republish, Runnable changed) {
        this.republish = republish;
        this.localChanged = changed;
    }

    private <T> void bind(ModuleManager modules, Capability<T> capability, String version) {
        registrations.add(modules.watchCapability(capability,
            implementation -> bindings.provide(new ContractKey<>(capability.id(), version, capability.type()), implementation),
            () -> {
                bindings.revoke(capability.id());
                if (closed || local == null) return;
                var ids = new HashSet<String>();
                local.getArtifacts().forEach(artifact -> {
                    if (artifact.getContracts().stream().anyMatch(contract -> contract.getId().equals(capability.id()))) {
                        ids.add(artifact.getId());
                    }
                });
                var retired = refuseLocalDependents(ids, "needs module " + capability.id());
                if (!retired.isEmpty()) localAvailabilityChanged(retired);
            }));
    }

    /** Local generation allocation is independent from cloud desired/publication counters. */
    public CompletableFuture<RuntimeGeneration> activateNext(List<ArtifactRequest> requests, BooleanSupplier stillCurrent) {
        scheduler.assertServerThread();
        return activate(requestedGeneration + 1, requests, stillCurrent);
    }

    @Override public CompletableFuture<RuntimeGeneration> activate(long generation, List<ArtifactRequest> requests) {
        return activate(generation, requests, () -> true);
    }

    private CompletableFuture<RuntimeGeneration> activate(long generation, List<ArtifactRequest> requests, BooleanSupplier stillCurrent) {
        scheduler.assertServerThread();
        String refusal = closed ? "the extension host is closed"
            : restartRequired ? "a restart is required: " + restartReason
            : !stillCurrent.getAsBoolean() ? "the activation was superseded"
            : generation <= requestedGeneration ? "generation " + generation + " is not newer than " + requestedGeneration : null;
        if (refusal != null) {
            return CompletableFuture.failedFuture(new IllegalStateException("Extension activation refused: " + refusal));
        }
        if (requests.size() > ActivationPlan.MAX_EXTENSIONS) {
            return CompletableFuture.failedFuture(new IllegalArgumentException("Too many extension artifacts"));
        }
        requestedGeneration = generation;
        // Snapshot caller-owned metadata before handing it to the I/O worker.
        var detached = requests.stream().map(it -> new ArtifactRequest(it.getPath(), it.getAdmittedRelease().deepCopy())).toList();
        var contracts = bindings.available();
        CompletableFuture<RuntimeGeneration> result = new CompletableFuture<>();
        pending.add(result);
        io.submit(() -> ArtifactAdmission.prepare(detached, platform, contracts), () -> null).whenComplete((verified, failure) -> {
            if (closed) { result.completeExceptionally(new IllegalStateException("Extension host is closed")); return; }
            try {
                scheduler.execute(() -> {
                    pending.remove(result);
                    try {
                        if (closed || !stillCurrent.getAsBoolean() || generation != requestedGeneration) {
                            result.completeExceptionally(new IllegalStateException("Extension activation was superseded")); return;
                        }
                        if (failure != null || verified == null) {
                            result.completeExceptionally(failure != null ? failure : new IllegalStateException("Extension admission queue is full")); return;
                        }
                        try { result.complete(activateVerified(generation, verified)); }
                        catch (Exception | LinkageError error) { result.completeExceptionally(error); }
                    } finally { convergeLocal(); }
                });
            } catch (RuntimeException error) { result.completeExceptionally(error); }
        });
        return result;
    }

    private RuntimeGeneration activateVerified(long generation, List<VerifiedArtifact> verified) {
        Map<String, String> hashes = new TreeMap<>();
        verified.forEach(it -> hashes.put(it.getId(), it.getArtifactSha256()));
        if (installedHashes != null && !installedHashes.isEmpty() && !installedHashes.equals(hashes)) {
            throw new IllegalStateException("Extension JAR changes require a controlled server restart");
        }
        // Classloaders belong to the installed code set, not to each gameplay publication.
        var available = bindings.available();
        ActivationPlan.resolve(verified, available); // Provider loss is refused before any class initialization.
        // Re-admitting unchanged resident code must not retire a published program set.
        // Admission request counters do not own gameplay publication generations.
        if (current != null && current.getActive() && Objects.equals(installedHashes, hashes)) return current;
        InstalledExtensions installed;
        try {
            if (installation == null || installation.getArtifacts().isEmpty()) {
                // Activation runs from a scheduled task, after every plugin finished onEnable, so declared providers are resolvable.
                var resolution = ProviderCheck.resolve(verified, providers);
                var loaded = ExtensionLoader.load(resolution.getReady(), available, resolution.getClassLoaders());
                installed = new InstalledExtensions(verified, loaded, resolution.getIssues(), scheduler, extensionLoggers::get);
                installed.blocked().forEach(blocked -> plugin.getLogger().warning("[Extensions] " + blocked.getArtifact().getId()
                    + " is blocked (" + blocked.getReason().getWireName() + ")" + describe(blocked.getIssues())));
            } else installed = installation;
        } catch (Exception | LinkageError failure) {
            // Construction may already have run arbitrary JVM initialization. Do not repeatedly
            // initialize failed extension code in this process and pretend it was rolled back.
            requireRestart("extension code failed to load", failure);
            throw failure;
        }
        var next = new GenerationHost(generation, installed.start(), scheduler, bindings, diagnostic -> {
            logDiagnostic(plugin.getLogger(), diagnostic);
            return Unit.INSTANCE;
        }, new HostLimits());
        if (current != null) {
            current.close();
            if (current.getPendingJobs() != 0) {
                next.close();
                // A fresh code set was initialized by this activation and is discarded with it; the resident one keeps its hooks.
                if (installed != installation) installed.stop();
                requireRestart("retired extension work did not cancel", null);
                throw new IllegalStateException("Retired extension work did not cancel; restart required before activation");
            }
        }
        installation = installed;
        installedHashes = Map.copyOf(hashes);
        current = next;
        // Local code joins afterwards and never fails first-party activation: what cannot join waits for a local reload.
        swapLocal();
        // First-party code may claim an ID or entry a local jar already uses, or serve one it depends on: the local set follows.
        var resolved = LocalExtensionFolder.resolve(localFound, installed.getArtifacts(), bindings.available(), runningFirstParty());
        if (!resolved.getVerified().keySet().equals(localState.getVerified().keySet())) retryLocal();
        return current;
    }

    /**
     * Rescans the local folder and applies what changed: an unchanged jar keeps running untouched; a changed or
     * removed one, and whatever depends on it, retires (its programs end), shuts down and is replaced; a new one
     * is added to the running generation. The first-party set is not part of it. A request made while a reload
     * runs completes after one more scan, so it sees the folder as it is then.
     */
    public CompletableFuture<Void> reloadLocal() {
        scheduler.assertServerThread();
        if (closed) return CompletableFuture.failedFuture(new IllegalStateException("The extension host is closed"));
        if (localReload != null) {
            if (localRescan == null) localRescan = new CompletableFuture<>();
            return localRescan;
        }
        var result = new CompletableFuture<Void>();
        localReload = result;
        var folder = localFolder;
        io.submit(() -> LocalExtensionFolder.scan(folder, platform), () -> null)
            .whenComplete((scan, failure) -> {
                if (closed) return;
                try {
                    scheduler.execute(() -> {
                        localReload = null;
                        var rescan = localRescan;
                        localRescan = null;
                        try { finishLocalReload(result, scan, failure); }
                        finally {
                            if (rescan != null) reloadLocal().whenComplete((ignored, error) -> {
                                if (error == null) rescan.complete(null); else rescan.completeExceptionally(error);
                            });
                        }
                    });
                } catch (RuntimeException error) {
                    result.completeExceptionally(error);
                }
            });
        return result;
    }

    private void retryLocal() {
        plugin.getServer().getScheduler().runTask(plugin, () -> { if (!closed) reloadLocal(); });
    }

    private void finishLocalReload(CompletableFuture<Void> result, LocalScan scan, Throwable failure) {
        if (closed) { result.completeExceptionally(new IllegalStateException("The extension host is closed")); return; }
        try {
            if (failure != null || scan == null) {
                result.completeExceptionally(failure != null ? failure : new IllegalStateException("Extension admission queue is full"));
                return;
            }
            applyLocal(scan);
            result.complete(null);
        } catch (RuntimeException | LinkageError error) {
            result.completeExceptionally(error);
        } finally {
            localScanComplete = true;
            resumeLocalPublication();
        }
    }

    /** The local code a reload brings in: [artifacts] stay admitted, [loaded] is the part whose providers resolved and that linked. */
    private record LocalLoad(List<VerifiedArtifact> artifacts, List<LoadedExtension> loaded, List<ProviderIssue> issues) {}

    private record Delta(Set<String> retire, List<LoadedExtension> add) {}

    private void applyLocal(LocalScan scan) {
        var boot = !localStarted;
        localStarted = true;
        var firstParty = installation == null ? List.<VerifiedArtifact>of() : installation.getArtifacts();
        var running = runningFirstParty();
        var resolved = LocalExtensionFolder.resolve(scan, firstParty, bindings.available(), running);
        var refused = new ArrayList<>(resolved.getRefused());
        var files = new HashMap<String, String>();
        resolved.getVerified().forEach((file, artifact) -> files.put(artifact.getId(), file));
        var before = local == null ? List.<VerifiedArtifact>of() : local.getArtifacts();
        // Rebuilt: what changed or vanished, what is not running (a provider may be back), and everything that depends on them.
        var broken = new HashSet<String>();
        var blockedNow = new HashSet<String>();
        if (local != null) local.blocked().forEach(it -> blockedNow.add(it.getArtifact().getId()));
        var digests = new HashMap<String, String>();
        resolved.getVerified().values().forEach(it -> digests.put(it.getId(), it.getArtifactSha256()));
        for (var artifact : before) {
            if (blockedNow.contains(artifact.getId()) || !artifact.getArtifactSha256().equals(digests.get(artifact.getId()))) broken.add(artifact.getId());
        }
        var retire = ActivationPlan.dependents(before, broken);
        var kept = before.stream().filter(it -> !retire.contains(it.getId())).toList();
        var keptIds = new HashSet<String>();
        kept.forEach(it -> keptIds.add(it.getId()));
        var toLoad = resolved.getVerified().values().stream().filter(it -> !keptIds.contains(it.getId())).toList();
        var load = loadLocal(toLoad, running, kept, files, refused);

        if (current != null && current.getActive() && pending.isEmpty()) {
            var target = new LinkedHashMap<String, LoadedExtension>();
            if (local != null) local.getLoaded().forEach(it -> { if (keptIds.contains(it.getArtifact().getId())) target.put(it.getArtifact().getId(), it); });
            load.loaded().forEach(it -> target.put(it.getArtifact().getId(), it));
            var delta = delta(current, target);
            try { current.checkReplacement(delta.retire(), delta.add()); }
            catch (RuntimeException failure) {
                // The new set cannot join: it never starts, and the running local extensions stay as they are.
                load.artifacts().forEach(it -> refused.add(new LocalRefusal(files.get(it.getId()), it.getId(),
                    LocalRefusal.Reason.LOAD_FAILED, explain(failure))));
                localState = new LocalScan(localState.getVerified(), refused);
                logLocal(boot);
                localChanged.run();
                return;
            }
        }

        var retiredEntries = new HashSet<String>();
        before.stream().filter(it -> retire.contains(it.getId())).forEach(it -> retiredEntries.addAll(it.getEntryIds()));
        if (!retire.isEmpty() && localHost != null && localHost.getActive()) localHost.retireExtensions(retire);
        if (local == null) {
            if (!load.artifacts().isEmpty()) local = new InstalledExtensions(load.artifacts(), load.loaded(), load.issues(), scheduler, extensionLoggers::get);
        } else local.replace(retire, load.artifacts(), load.loaded(), load.issues());
        if (local != null) local.start();
        var changed = new HashSet<>(retire);
        load.artifacts().forEach(artifact -> changed.add(artifact.getId()));
        if (!changed.isEmpty()) localEpoch++;
        localFound = scan;
        localState = new LocalScan(local == null ? Map.of() : filesOf(resolved, local), refused);
        logLocal(boot);
        if (pending.isEmpty()) swapLocal();
        localRepublishPending |= graphs.usesLocalPins(changed) || (!retiredEntries.isEmpty() && graphs.usesEntries(retiredEntries));
        localChanged.run();
    }

    /**
     * Loads each of [toLoad] on its own, in dependency order, so one that fails to link or register is
     * refused with its dependents while the others load. [running] and [kept] are the extensions already
     * loaded that these may depend on.
     */
    private LocalLoad loadLocal(List<VerifiedArtifact> toLoad, List<VerifiedArtifact> running, List<VerifiedArtifact> kept,
        Map<String, String> files, List<LocalRefusal> refused) {
        if (toLoad.isEmpty()) return new LocalLoad(List.of(), List.of(), List.of());
        var resolution = ProviderCheck.resolve(toLoad, providers);
        var contracts = bindings.available();
        var external = new ArrayList<>(running);
        external.addAll(kept);
        var loaded = new ArrayList<LoadedExtension>();
        var failed = new HashSet<String>();
        for (var artifact : ActivationPlan.resolve(resolution.getReady(), contracts, external)) {
            var id = artifact.getId();
            var lost = artifact.getDependencies().stream().filter(it -> failed.contains(it.getId())).findFirst();
            if (lost.isPresent()) {
                failed.add(id);
                refused.add(new LocalRefusal(files.get(id), id, LocalRefusal.Reason.DEPENDENCY_UNRESOLVED,
                    "needs " + lost.get().getId() + ", which failed to load"));
                continue;
            }
            var visible = new ArrayList<>(external);
            loaded.forEach(it -> visible.add(it.getArtifact()));
            try {
                var candidate = ExtensionLoader.load(List.of(artifact), contracts,
                    Map.of(id, resolution.getClassLoaders().getOrDefault(id, List.of())), visible).getFirst();
                GenerationHost.checkRuntime(candidate, bindings);
                loaded.add(candidate);
            } catch (Exception | LinkageError failure) {
                failed.add(id);
                refused.add(new LocalRefusal(files.get(id), id, LocalRefusal.Reason.LOAD_FAILED, explain(failure)));
            }
        }
        // A provider-blocked extension has no code to load, but it still waits on what failed.
        for (var id : ActivationPlan.dependents(toLoad, failed)) {
            if (failed.add(id)) refused.add(new LocalRefusal(files.get(id), id, LocalRefusal.Reason.DEPENDENCY_UNRESOLVED,
                "needs an extension that failed to load"));
        }
        var admitted = toLoad.stream().filter(it -> !failed.contains(it.getId())).toList();
        var issues = resolution.getIssues().stream().filter(it -> !failed.contains(it.getExtensionId())).toList();
        return new LocalLoad(admitted, loaded.stream().filter(it -> !failed.contains(it.getArtifact().getId())).toList(), issues);
    }

    private static Map<String, VerifiedArtifact> filesOf(LocalScan resolved, InstalledExtensions installed) {
        var ids = new HashSet<String>();
        installed.getArtifacts().forEach(it -> ids.add(it.getId()));
        var files = new LinkedHashMap<String, VerifiedArtifact>();
        resolved.getVerified().forEach((file, artifact) -> { if (ids.contains(artifact.getId())) files.put(file, artifact); });
        return files;
    }

    /** One line for the folder, then one for every jar that is blocked or refused: at boot, and whenever a reload leaves something to say. */
    private void logLocal(boolean boot) {
        var loaded = localState.getVerified();
        var blocked = local == null ? List.<BlockedExtension>of() : local.blocked();
        var refused = localState.getRefused();
        if (!boot && loaded.isEmpty() && refused.isEmpty()) return;
        plugin.getLogger().info("[Extensions] Local extensions: " + (loaded.size() - blocked.size()) + " active, "
            + blocked.size() + " blocked, " + refused.size() + " refused");
        loaded.forEach((file, artifact) -> blocked.stream().filter(it -> it.getArtifact().getId().equals(artifact.getId())).findFirst()
            .ifPresent(it -> plugin.getLogger().warning("[Extensions] Local " + file + " blocked (" + it.getReason().getWireName() + ")"
                + describe(it.getIssues()))));
        for (var refusal : refused) plugin.getLogger().warning("[Extensions] Local " + refusal.getFile()
            + " refused (" + refusal.getReason().getWireName() + "): " + refusal.getDetail());
    }

    private static String explain(Throwable failure) {
        var parts = new ArrayList<String>();
        for (Throwable cause = failure; cause != null && parts.size() < 3; cause = cause.getCause()) {
            var message = cause.getMessage();
            parts.add(cause instanceof AdmissionException && message != null ? message
                : cause.getClass().getSimpleName() + (message == null ? "" : ": " + message));
        }
        return String.join(" <- ", parts);
    }

    /** What [host] must retire and add so that it runs exactly [target] of the local code, given what the local set joined it with. */
    private Delta delta(GenerationHost host, Map<String, LoadedExtension> target) {
        var held = host == localHost ? joined : Map.<String, LoadedExtension>of();
        var retire = new HashSet<String>();
        held.forEach((id, code) -> { if (target.get(id) != code) retire.add(id); });
        var add = target.values().stream().filter(it -> held.get(it.getArtifact().getId()) != it).toList();
        return new Delta(retire, add);
    }

    /**
     * Makes the running generation run the local extensions that run: first-party programs keep running and a
     * local change never requires a restart. Without first-party code the local extensions run in a generation of
     * their own. A set that cannot join leaves the generation as it was and waits for a reload.
     */
    private void swapLocal() {
        var target = new LinkedHashMap<String, LoadedExtension>();
        if (local != null) local.runnable().forEach(it -> target.put(it.getArtifact().getId(), it));
        var host = current;
        if (host != null && host.getActive()) {
            var delta = delta(host, target);
            try { host.replaceExtensions(delta.retire(), delta.add()); }
            catch (RuntimeException failure) {
                plugin.getLogger().warning("[Extensions] Local extensions wait for a reload: " + explain(failure));
                localHost = null;
                joined = Map.of();
                retryLocal();
                return;
            }
            localHost = host;
            joined = target;
            if (!delta.retire().isEmpty() || !delta.add().isEmpty()) localEpoch++;
        } else if (installation == null && !target.isEmpty()) {
            requestedGeneration++;
            current = new GenerationHost(requestedGeneration, List.of(), scheduler, bindings, diagnostic -> {
                logDiagnostic(plugin.getLogger(), diagnostic);
                return Unit.INSTANCE;
            }, new HostLimits());
            current.replaceExtensions(Set.of(), List.copyOf(target.values()));
            localHost = current;
            joined = target;
        } else {
            localHost = null;
            joined = Map.of();
        }
    }

    /** After a pending activation ends, either way: the local set joins whatever generation now runs. */
    private void convergeLocal() {
        if (closed || !pending.isEmpty()) return;
        if (local != null || !joined.isEmpty()) swapLocal();
        resumeLocalPublication();
    }

    private void resumeLocalPublication() {
        if (!localScanComplete || !pending.isEmpty()) return;
        var wasWaiting = graphs.localScanFinished();
        var requested = localRepublishPending;
        localRepublishPending = false;
        if (wasWaiting || requested) republish.run();
    }

    /** First-party extensions that run now: a local extension may depend only on these. */
    private List<VerifiedArtifact> runningFirstParty() {
        if (installation == null || current == null || !current.getActive()) return List.of();
        return installation.runnable().stream().map(LoadedExtension::getArtifact).toList();
    }

    /** Sticky for this process; logged once with its cause, since every later activation only repeats the refusal. */
    private void requireRestart(String reason, Throwable cause) {
        Throwable root = cause;
        while (root != null && root.getCause() != null) root = root.getCause();
        restartReason = root == null ? reason : reason + " (" + root.getClass().getSimpleName() + ": " + root.getMessage() + ")";
        if (restartRequired) return;
        restartRequired = true;
        plugin.getLogger().log(Level.SEVERE, "[Extensions] Extension host needs a server restart: " + restartReason, cause);
    }

    public record ArtifactEvidence(String id, String version, String artifactSha256, String manifestSha256) {}
    /**
     * {@code artifacts}: the first-party code set, admitted once {@code firstPartyActive}; {@code local}: the local
     * extensions that run in {@code runtime}; {@code localEpoch}: changes whenever the local set does.
     */
    public record PublicationHostSnapshot(RuntimeGeneration runtime, List<VerifiedArtifact> artifacts,
        Set<ContractVersion> contracts, HostPlatform platform, boolean firstPartyActive, List<VerifiedArtifact> local, long localEpoch,
        boolean localScanComplete) {
        public PublicationHostSnapshot {
            artifacts = List.copyOf(artifacts);
            contracts = Set.copyOf(contracts);
            local = List.copyOf(local);
        }
    }

    public PublicationHostSnapshot publicationSnapshot() {
        scheduler.assertServerThread();
        var currentLocal = local != null && localHost == current && current != null && current.getActive()
            ? local.runnable().stream().filter(it -> joined.get(it.getArtifact().getId()) == it).map(LoadedExtension::getArtifact).toList()
            : List.<VerifiedArtifact>of();
        return new PublicationHostSnapshot(current,
            installation == null ? List.of() : installation.getArtifacts(),
            bindings.available(), platform, installation != null,
            currentLocal, localEpoch, localScanComplete && pending.isEmpty());
    }

    /** The entries of admitted extensions that are blocked, whose graphs do not run. Cheap: read on every graph call. */
    public Set<String> unavailableEntries() {
        scheduler.assertServerThread();
        var first = installation == null ? Set.<String>of() : installation.unavailableEntries();
        var second = local == null ? Set.<String>of() : local.unavailableEntries();
        if (second.isEmpty()) return first;
        if (first.isEmpty()) return second;
        var all = new HashSet<>(first);
        all.addAll(second);
        return all;
    }

    /** An admitted extension that does not run: its {@code reason} is an observation reason. */
    public record BlockedEvidence(String id, String artifactSha256, String reason, List<ProviderIssue> issues) {}
    /** A jar of the local folder that loaded; {@code blocked} is null while it runs. */
    public record LocalEvidence(String file, VerifiedArtifact artifact, BlockedEvidence blocked) {}

    /** The local folder: what loaded and what was refused. */
    public record LocalSnapshot(List<LocalEvidence> loaded, List<LocalRefusal> refused) {}

    /**
     * {@code artifacts} and {@code blocked}: the first-party code set, {@code active} once it runs.
     * {@code skippedGraphs}: published graphs that do not run because they use a blocked extension's entries;
     * {@code skippedBy}: each of them with the extensions behind it.
     */
    public record InstallationSnapshot(List<ArtifactEvidence> artifacts, Set<ContractVersion> contracts,
        boolean active, boolean restartRequired, long generation, List<BlockedEvidence> blocked, Set<String> skippedGraphs,
        Map<String, Set<String>> skippedBy, LocalSnapshot local) {}

    /** Actual admitted code and live bindings; release declarations alone never supply this view. */
    public InstallationSnapshot installationSnapshot() {
        scheduler.assertServerThread();
        var artifacts = installation == null ? List.<ArtifactEvidence>of() : installation.getArtifacts().stream().map(artifact ->
            new ArtifactEvidence(artifact.getId(), artifact.getVersion(), artifact.getArtifactSha256(), artifact.getManifestSha256())).toList();
        var blocked = installation == null ? List.<BlockedEvidence>of() : installation.blocked().stream().map(ExtensionCoordinator::evidence).toList();
        var loaded = new ArrayList<LocalEvidence>();
        localState.getVerified().forEach((file, artifact) -> loaded.add(new LocalEvidence(file, artifact, local == null ? null
            : local.blocked().stream().filter(it -> it.getArtifact().getId().equals(artifact.getId())).findFirst().map(ExtensionCoordinator::evidence).orElse(null))));
        var owners = new HashMap<String, String>();
        for (var set : Arrays.asList(installation, local))
            if (set != null) set.getArtifacts().forEach(artifact -> artifact.getEntryIds().forEach(entry -> owners.put(entry, artifact.getId())));
        var skippedBy = new TreeMap<String, Set<String>>();
        var withheldBy = graphs.withheldGraphExtensions();
        graphs.skippedGraphEntries().forEach((key, entries) -> {
            var ids = new TreeSet<>(withheldBy.getOrDefault(key, Set.of()));
            if (!withheldBy.containsKey(key)) entries.forEach(entry -> { var owner = owners.get(entry); if (owner != null) ids.add(owner); });
            skippedBy.put(key, ids);
        });
        return new InstallationSnapshot(artifacts, Set.copyOf(bindings.available()), installation != null && current != null && current.getActive(),
            restartRequired, current == null ? 0 : current.getGeneration(), blocked, graphs.skippedGraphs(), skippedBy,
            new LocalSnapshot(loaded, List.copyOf(localState.getRefused())));
    }

    private static BlockedEvidence evidence(BlockedExtension blocked) {
        return new BlockedEvidence(blocked.getArtifact().getId(), blocked.getArtifact().getArtifactSha256(),
            blocked.getReason().getWireName(), List.copyOf(blocked.getIssues()));
    }

    /** One extension as an operator sees it; {@code blocked} is null while it runs, {@code file} null for first-party code. */
    public record ExtensionRow(VerifiedArtifact artifact, String origin, BlockedEvidence blocked, String file) {}

    /** Every loaded extension, first-party then local. */
    public List<ExtensionRow> extensionRows() {
        scheduler.assertServerThread();
        var rows = new ArrayList<ExtensionRow>();
        if (installation != null) installation.getArtifacts().forEach(artifact -> rows.add(new ExtensionRow(artifact, "first-party",
            installation.blocked().stream().filter(it -> it.getArtifact() == artifact).findFirst().map(ExtensionCoordinator::evidence).orElse(null), null)));
        installationSnapshot().local().loaded().forEach(it -> rows.add(new ExtensionRow(it.artifact(), "local", it.blocked(), it.file())));
        return rows;
    }

    /** True while an admitted code set is between verification and activation; callers must not start another. */
    public boolean activationPending() {
        scheduler.assertServerThread();
        return !pending.isEmpty();
    }

    /** Cancel admission without interrupting an already admitted offline gameplay generation. */
    public void cancelPendingActivation() {
        scheduler.assertServerThread();
        requestedGeneration++;
        pending.forEach(future -> future.completeExceptionally(new IllegalStateException("Extension activation was superseded")));
        pending.clear();
        convergeLocal();
    }

    /**
     * Retires the running generation (publication change, unlink, refusal). Lifecycle hooks are not touched: they
     * run only at server start (the first activation), server stop ({@link #close()}) and an explicit
     * {@link #reloadInstallation()} (owner decision Q27), so resident extension instances stay initialized.
     */
    public void retireInstallation() {
        scheduler.assertServerThread();
        cancelPendingActivation();
        if (current != null) {
            current.close();
            if (current.getPendingJobs() != 0) requireRestart("retired extension work did not cancel", null);
        }
    }

    /** An explicit extensions reload: retires the generation, then runs every {@code shutdown} hook; the next activation runs {@code initialize} again. */
    public void reloadInstallation() {
        scheduler.assertServerThread();
        retireInstallation();
        if (installation != null) installation.stop();
    }

    @Override public Optional<RuntimeGeneration> current() {
        scheduler.assertServerThread();
        return Optional.ofNullable(current);
    }
    // Paper fires this before the plugin's own onDisable, so the shutdown hooks still see the provider working.
    @EventHandler public void onPluginDisable(PluginDisableEvent event) {
        if (event.getPlugin() == plugin) return;
        var name = event.getPlugin().getName();
        var retired = new TreeSet<String>();
        if (local != null) retired.addAll(local.providerDisabled(name, ids -> {
            if (current != null) current.retireExtensions(ids);
        }));
        var firstParty = installation == null ? Set.<String>of() : installation.providerDisabled(name, ids -> {
            retired.addAll(refuseLocalDependents(ids, "a required first-party extension stopped"));
            if (current != null) current.retireExtensions(ids);
        });
        if (!retired.isEmpty()) localAvailabilityChanged(retired);
        if (!firstParty.isEmpty()) plugin.getLogger().warning("[Extensions] " + name
            + " was disabled; blocked " + String.join(", ", new TreeSet<>(firstParty)) + " until the server restarts");
        if (!retired.isEmpty()) plugin.getLogger().warning("[Extensions] " + name
            + " was disabled; blocked " + String.join(", ", retired) + " until a local reload");
    }

    private Set<String> refuseLocalDependents(Set<String> unavailable, String detail) {
        if (local == null || unavailable.isEmpty()) return Set.of();
        var dependents = ActivationPlan.dependents(local.getArtifacts(), unavailable);
        var ids = new HashSet<String>();
        var kept = new LinkedHashMap<>(localState.getVerified());
        var refused = new ArrayList<>(localState.getRefused());
        localState.getVerified().forEach((file, artifact) -> {
            if (!dependents.contains(artifact.getId())) return;
            ids.add(artifact.getId());
            kept.remove(file);
            refused.add(new LocalRefusal(file, artifact.getId(), LocalRefusal.Reason.DEPENDENCY_UNRESOLVED, detail));
        });
        if (ids.isEmpty()) return ids;
        if (current != null) current.retireExtensions(ids);
        local.replace(ids, List.of(), List.of(), List.of());
        localState = new LocalScan(kept, refused);
        return ids;
    }

    private void localAvailabilityChanged(Set<String> retired) {
        localEpoch++;
        if (pending.isEmpty()) swapLocal();
        localRepublishPending |= graphs.usesLocalPins(retired);
        resumeLocalPublication();
        localChanged.run();
    }

    private static String describe(List<ProviderIssue> issues) {
        if (issues.isEmpty()) return "";
        var parts = new ArrayList<String>();
        for (var issue : issues) parts.add(issue.getPlugin() + " " + issue.getState().getWireName()
            + (issue.getFoundVersion() == null ? "" : " " + issue.getFoundVersion())
            + (issue.getRequired() == null ? "" : ", needs " + issue.getRequired()));
        return ": " + String.join("; ", parts);
    }

    @EventHandler public void onQuit(PlayerQuitEvent event) {
        if (current != null) current.retirePlayer(event.getPlayer().getUniqueId());
    }
    @Override public void close() {
        scheduler.assertServerThread();
        if (closed) return;
        closed = true;
        var closeFailure = new IllegalStateException("Extension host is closed");
        if (localReload != null) localReload.completeExceptionally(closeFailure);
        if (localRescan != null) localRescan.completeExceptionally(closeFailure);
        localReload = null;
        localRescan = null;
        if (current != null) {
            current.close();
            if (current.getPendingJobs() != 0) plugin.getLogger().warning("Extension shutdown retains " + current.getPendingJobs() + " uncancellable jobs; owned resources were retired");
        }
        // Local extensions may depend on first-party ones: they shut down while those still run.
        if (local != null) local.stop();
        if (installation != null) installation.stop();
        pending.forEach(future -> future.completeExceptionally(new IllegalStateException("Extension host is closed")));
        pending.clear();
        for (int i = registrations.size() - 1; i >= 0; i--) registrations.get(i).close();
        registrations.clear();
        org.bukkit.event.HandlerList.unregisterAll(this);
        io.close();
    }
}
