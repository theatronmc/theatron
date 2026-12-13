package com.apeyron.theatron.plugin.provisioning;

import com.apeyron.theatron.plugin.link.Frames;
import com.apeyron.theatron.plugin.link.ServerCredential;
import com.apeyron.theatron.plugin.link.TheatronHttp;
import com.apeyron.theatron.plugin.runtime.InstallationProofSigner;
import com.apeyron.theatron.plugin.module.ModuleManager;
import com.apeyron.theatron.plugin.provider.ProviderResolution;
import com.apeyron.theatron.plugin.provider.ProviderResolver;
import com.apeyron.theatron.plugin.ui.Branding;
import com.apeyron.theatron.plugin.ui.DownloadProgress;
import com.apeyron.theatron.plugin.ui.OpsNotice;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.chat.ChatPresentation;
import com.apeyron.theatron.api.provider.ManagedProviders;
import com.apeyron.theatron.plugin.update.VerifiedDownload;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.logger.slf4j.ComponentLogger;

import org.bukkit.Bukkit;
import org.bukkit.plugin.Plugin;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executor;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.function.Consumer;
import java.util.logging.Level;
import java.util.logging.Logger;
import java.util.stream.Stream;

/**
 * Auto-provisions AND updates the capability providers a scenario pins, from the engine-served
 * manifest on the link (sprint 20, ADR-0037 amendment / ADR-0039) — no longer from a bundled
 * manifest: the pins are served over the authenticated link, so the plugin ships none of its own.
 *
 * <h2>Link-gated by design</h2>
 *
 * <p>The dependency mirror is PRIVATE. Each pin carries an S3 {@code key}, not a public url; the only
 * way to the bytes is the installation-proof-guarded engine endpoint that mints a short-lived
 * presigned URL. So a server with no link identity provisions nothing — which is fine, because a
 * server must link to be useful anyway. There is deliberately no second, unauthenticated download
 * path ({@code ponytail:} do not build one to preserve an offline install nobody reaches unlinked).
 *
 * <h2>Add, and update — each with the safe target (no hot-swap)</h2>
 *
 * <ul>
 *   <li>a <b>new</b> dependency (no Theatron-managed copy, and no operator copy of it) is placed
 *       directly into the plugins folder — nothing is running to lock, it loads at the next restart;</li>
 *   <li>an <b>updated</b> one (our managed copy exists but its SHA differs from the pin) is staged
 *       through {@link org.bukkit.Server#getUpdateFolderFile()} under the managed filename, never
 *       overwriting a possibly-locked running jar — the same discipline as the plugin's own jar.</li>
 * </ul>
 *
 * <p>Every artifact is SHA-256-verified against the pin from the AUTHENTICATED link before it is
 * placed or staged; a mismatch is deleted and never reaches disk. A dependency the operator already
 * installed themselves is respected and never doubled.
 *
 * <h2>Bedrock Provider Set (ADR-0147)</h2>
 *
 * <ul>
 *   <li>A pin with an {@code upstreamUrl} (GPLv3 ViaVersion/ViaBackwards, which Theatron may not
 *       convey) is fetched from that HTTPS URL instead of presigning its {@code key}, only from a
 *       {@link #UPSTREAM_HOSTS} host, and verified exactly like a mirrored pin.</li>
 *   <li>While the plan carries a {@code bedrock} section, a Set member (key under
 *       {@code provider/<geyser|floodgate|viaversion|viabackwards>/}) that the operator runs as an
 *       enabled plugin is ADOPTED instead of left alone (the ADR-0147 §4 exception to ADR-0086):
 *       its own file is staged over only by a newer pin ({@link ProviderVersions}), after a copy of
 *       the operator's build is kept in {@code provider-backup/}, and when the plan drops it the
 *       ledger forgets it and the jar stays. Without a {@code bedrock} section nothing is adopted.</li>
 *   <li>A provider placed for the first time gets the first-install seed a module declared for it
 *       ({@link ProviderSeedDeclarations}); {@link #applyProviderSeeds} applies it at boot until the
 *       module records it done. When its {@code config.yml} is already there (the operator's own
 *       earlier install) it gets no seed and that configuration stays the operator's.</li>
 * </ul>
 *
 * <h2>Threading (ADR-0012)</h2>
 *
 * <p>{@link #provisionFromLink} is called on a network thread; it hands all I/O to a Bukkit async
 * worker, so the link callback never blocks and Bukkit is never touched off the main thread beyond
 * the scheduler handoff.
 */
public final class Provisioner {

    /** Java mirror of {@code BEDROCK_UPSTREAM_HOSTS}: the only hosts an upstream pin may name. */
    static final Set<String> UPSTREAM_HOSTS =
        Set.of("download.geysermc.org", "hangar.papermc.io", "hangarcdn.papermc.io");

    private static final Duration REQUEST_TIMEOUT = Duration.ofMinutes(5);
    private static final Duration RESOLVE_TIMEOUT = Duration.ofSeconds(20);
    private static final String WORK_DIR = ".theatron-provisioning";
    private static final byte[] EMPTY_BODY = new byte[0];

    private final Plugin plugin;
    private final Logger log;
    private final ComponentLogger out;
    private final Supplier<String> engineUrl;
    private final ServerCredential credential;
    private final Supplier<Optional<InstallationProofSigner>> installationProofSigner;
    private final HttpClient http;
    private final java.util.concurrent.ExecutorService ioPool;
    private final DownloadProgress progress;
    private final ManagedModuleState managedModules;
    private final ManagedProviderState managedProviders;
    private volatile long installationGeneration = -1;
    private volatile String installationState = "idle";
    private volatile boolean restartPending;
    private volatile List<String> lastFailures = List.of();
    private final AnnouncementGate runtimeAnnouncements = new AnnouncementGate();
    private volatile List<String> stagedModules = List.of();
    private volatile String planHash;
    private volatile int desiredModuleCount;
    private final VolatileProviderHealth<ProviderResolution> providerHealth =
        new VolatileProviderHealth<>();
    private volatile Frames.ModulePlan readyPlan;
    private volatile ManagedProviders.PlanCommit lastCommit;
    private final List<java.util.function.Consumer<ManagedProviders.PlanCommit>> commitListeners =
        new CopyOnWriteArrayList<>();
    /** Main-thread snapshot of Paper's plugins, for adoption. A seam so tests name their own. */
    Supplier<List<RunningPlugin>> runningPlugins =
        () -> observeRunningPlugins(Bukkit.getPluginManager().getPlugins());

    /** One Paper plugin as the main thread saw it: enough to adopt it off-thread. */
    record RunningPlugin(String name, String version, boolean enabled, Path jar) {}

    public long beginConnection() {
        return providerHealth.beginConnection();
    }

    public void clearConnection(long generation) {
        providerHealth.clear(generation);
    }

    public boolean ownsConnection(long generation) {
        return providerHealth.owns(generation);
    }

    public Provisioner(
        Plugin plugin,
        ComponentLogger out,
        Supplier<String> engineUrl,
        ServerCredential credential,
        Supplier<Optional<InstallationProofSigner>> installationProofSigner
    ) {
        this(plugin, out, engineUrl, credential, installationProofSigner, TheatronHttp::newClient);
    }

    Provisioner(
        Plugin plugin,
        ComponentLogger out,
        Supplier<String> engineUrl,
        ServerCredential credential,
        Supplier<Optional<InstallationProofSigner>> installationProofSigner,
        Function<Executor, HttpClient> httpClient
    ) {
        this.plugin = plugin;
        this.log = plugin.getLogger();
        this.out = out;
        this.engineUrl = engineUrl;
        this.credential = credential;
        this.installationProofSigner = installationProofSigner;
        // The provisioner's own client + I/O pool — never the link's single-thread timer (see
        // TheatronHttp): sharing it would stall the connect. Daemon so shutdown never waits on it.
        // Kept as a field so onDisable can shut it (a re-enable builds a fresh Provisioner; the old
        // pool + HttpClient must not leak).
        this.ioPool = java.util.concurrent.Executors.newCachedThreadPool(r -> {
            Thread t = new Thread(r, "theatron-provision-io");
            t.setDaemon(true);
            return t;
        });
        this.http = httpClient.apply(this.ioPool);
        this.progress = new DownloadProgress(plugin);
        this.managedModules = new ManagedModuleState(plugin.getDataFolder().toPath());
        this.managedProviders = new ManagedProviderState(plugin.getDataFolder().toPath());
    }

    /** Release the I/O pool + HttpClient — called from onDisable so a plugin reload does not leak them. */
    public void shutdown() {
        progress.shutdown();
        ioPool.shutdownNow();
    }

    public void observePlan(long connectionGeneration, Frames.ModulePlan plan) {
        // A notice without a ready plan must never adopt, nor publish, with an older plan's section.
        if (plan == null || !plan.ready()) readyPlan = null;
        if (plan == null) return;
        if (plan.ready()) {
            readyPlan = plan;
            planHash = plan.hash();
            desiredModuleCount = plan.desiredModules();
            return;
        }
        if (!providerHealth.replace(connectionGeneration, List.of())) return;
        installationGeneration = connectionGeneration;
        installationState = "plan-conflict";
        lastFailures = List.of(plan.message());
    }

    /**
     * How much of the installation one notice describes. A catalog notice that lists its modules is
     * COMPLETE: a managed artifact it omits is removed. A local development notice that lists the
     * checkout's provider pins is PROVIDERS: the modules, the checkout's own build, stay untouched,
     * and what they require comes from the loaded modules themselves. Any other notice only adds
     * (INCREMENTAL), so a notice without pins can never retire a provider.
     */
    public enum Scope {
        INCREMENTAL, PROVIDERS, COMPLETE;

        public static Scope of(JsonObject notice, boolean localDevelopment) {
            if (localDevelopment) return notice.has("dependencies") ? PROVIDERS : INCREMENTAL;
            return notice.has("modules") ? COMPLETE : INCREMENTAL;
        }

        boolean ownsModules() { return this == COMPLETE; }

        boolean ownsProviders() { return this != INCREMENTAL; }
    }

    /**
     * Provision + update the pins the engine served on link.ready / plugin.update. A no-op when an
     * incremental list is empty or the server holds no token (link-gated). Off-thread from here on.
     */
    public void provisionFromLink(
        long connectionGeneration,
        List<Frames.Dependency> deps,
        List<Frames.ModuleRelease> modules,
        Scope scope,
        Supplier<Set<String>> loadedModuleIds,
        Supplier<Set<String>> hotUnloadableModuleIds,
        Supplier<List<ModuleManager.ProviderEvidence>> providerEvidence,
        Consumer<Runnable> rescanModules,
        Supplier<Integer> activeModuleCount,
        Supplier<java.util.Map<String, String>> moduleFailures,
        Supplier<Set<String>> providerScopedModuleFailures,
        Consumer<Boolean> completion
    ) {
        // A complete, empty manifest means "remove every previously managed artifact it owns". It
        // is therefore work, even though there are no bytes to download.
        if (deps.isEmpty() && modules.isEmpty() && scope == Scope.INCREMENTAL) {
            if (!providerHealth.owns(connectionGeneration)) return;
            if (installationGeneration != connectionGeneration) {
                installationState = restartPending ? "restart-required" : "ready";
                lastFailures = List.of();
                installationGeneration = connectionGeneration;
            }
            completion.accept(switch (installationState) {
                case "ready", "ready-with-advisories", "degraded", "restart-required" -> true;
                default -> false;
            });
            return;
        }
        Optional<String> token = credential.get();
        if (token.isEmpty()) {
            completion.accept(false);
            return;
        }
        // Only a notice that owns providers carries the plan its pins came from: a catalog notice,
        // or a local development one whose Bedrock Set came with a module-less plan (ADR-0147 §3).
        // An incremental notice never adopts nor commits.
        Frames.ModulePlan plan = scope.ownsProviders() ? readyPlan : null;

        // ModuleManager is main-thread-owned. Capture its current set there, then hand only the
        // immutable snapshot to the I/O worker.
        plugin.getServer().getScheduler().runTask(plugin, () -> {
            Set<String> loadedSnapshot = Set.copyOf(loadedModuleIds.get());
            Set<String> hotUnloadableSnapshot = Set.copyOf(hotUnloadableModuleIds.get());
            List<ModuleManager.ProviderEvidence> evidenceSnapshot = List.copyOf(providerEvidence.get());
            Path updateDirectory = Bukkit.getUpdateFolderFile().toPath();
            Adoption adoption = plan != null && plan.bedrock() != null
                ? new Adoption(true, List.copyOf(runningPlugins.get())) : Adoption.NONE;
            plugin.getServer().getScheduler().runTaskAsynchronously(plugin,
                () -> provisionAll(deps, modules, scope, loadedSnapshot,
                    hotUnloadableSnapshot, evidenceSnapshot, providerEvidence, updateDirectory,
                    rescanModules, activeModuleCount, moduleFailures, providerScopedModuleFailures,
                    completion, token.get(),
                    connectionGeneration, plan, adoption));
        });
    }

    private synchronized void provisionAll(
        List<Frames.Dependency> deps,
        List<Frames.ModuleRelease> modules,
        Scope scope,
        Set<String> loadedModuleIds,
        Set<String> hotUnloadableModuleIds,
        List<ModuleManager.ProviderEvidence> providerEvidence,
        Supplier<List<ModuleManager.ProviderEvidence>> currentProviderEvidence,
        Path updateDirectory,
        Consumer<Runnable> rescanModules,
        Supplier<Integer> activeModuleCount,
        Supplier<java.util.Map<String, String>> moduleFailures,
        Supplier<Set<String>> providerScopedModuleFailures,
        Consumer<Boolean> completion,
        String token,
        long connectionGeneration,
        Frames.ModulePlan plan,
        Adoption adoption
    ) {
        Path pluginsDir = plugin.getDataFolder().getParentFile().toPath();
        List<ProviderResolution> resolutions = resolveProviders(
            deps, modules, scope, providerEvidence, pluginsDir, updateDirectory);
        if (!providerHealth.replace(connectionGeneration, resolutions)) return;
        installationGeneration = connectionGeneration;
        Set<String> suppressedCapabilities = resolutions.stream()
            .filter(resolution -> !resolution.shouldProvision())
            .map(ProviderResolution::capability)
            .collect(java.util.stream.Collectors.toSet());
        Set<String> explicitlyManaged = new java.util.HashSet<>(managedProviders.names());
        // Per dependency, the ledger entry it ends with; a null value is an operator-owned outcome.
        Map<String, ManagedProviderState.Entry> providerEntries = new LinkedHashMap<>();
        // Optional pins (Bedrock Set members) that failed: reported to modules, retried next notice.
        Map<String, String> optionalFailures = new LinkedHashMap<>();
        List<Path> moduleJars = new ArrayList<>();
        int total = deps.size() + modules.size();
        int index = 0;
        boolean rescan = false;
        List<String> restartRequired = new ArrayList<>();
        List<String> failures = new ArrayList<>();
        FileTransaction transaction = new FileTransaction(plugin.getDataFolder().toPath());
        installationState = "installing";
        try {
            for (Frames.ModuleRelease module : modules) {
                index++;
                try {
                    ModuleOutcome outcome = provisionModule(
                        module, loadedModuleIds.contains(module.id()), token, index, total, transaction);
                    if (outcome.bytes() != null) moduleJars.add(outcome.bytes());
                    rescan |= outcome.rescan();
                    if (outcome.restartNote() != null) restartRequired.add(outcome.restartNote());
                } catch (Exception e) {
                    failures.add("module " + module.id());
                    log.log(Level.WARNING, "[Theatron] Provisioning module " + module.id()
                        + " failed; the existing installation remains active.", e);
                }
            }
            for (Frames.Dependency dep : deps) {
                index++;
                if (dep.providesCapabilities().stream().anyMatch(suppressedCapabilities::contains)) {
                    log.info("[Theatron] Not provisioning " + dep.name()
                        + ": an operator-selected provider already occupies its capability.");
                    continue;
                }
                try {
                    ProviderOutcome outcome = provisionOne(dep, pluginsDir, updateDirectory, token, index,
                        total, transaction, adoption, () -> declaredSeeds(moduleJars));
                    if (outcome.restartNote() != null) restartRequired.add(outcome.restartNote());
                    // An operator-owned outcome also retires a stale ownership claim, so the resolver
                    // stops treating the operator's jar as an outdated copy of ours.
                    providerEntries.put(dep.name(), outcome.entry());
                    if (outcome.managed()) explicitlyManaged.add(dep.name());
                    else explicitlyManaged.remove(dep.name());
                } catch (Exception e) {
                    if (dep.required()) failures.add("dependency " + dep.name());
                    else optionalFailures.put(dep.name(), failureReason(e));
                    // One dependency failing must not stop the next, and must never take the server down.
                    log.log(Level.WARNING, "[Theatron] Provisioning dependency " + dep.name()
                        + " failed; the server is unaffected and links normally.", e);
                }
            }
            if (!failures.isEmpty()) {
                boolean unchanged = transaction.rollback();
                installationState = unchanged ? "failed" : "failed-rollback";
                lastFailures = List.copyOf(failures);
                announceFailure(failures, unchanged);
                completion.accept(false);
                return;
            }

            if (scope.ownsModules()) {
                Set<String> desiredIds = new java.util.HashSet<>();
                for (Frames.ModuleRelease module : modules) desiredIds.add(module.id());
                for (ManagedModuleState.Entry previous : managedModules.snapshot().values()) {
                    if (desiredIds.contains(previous.id())) continue;
                    Path installed = modulePath(plugin.getDataFolder().toPath(), previous.id());
                    Path staged = stagedModulePath(plugin.getDataFolder().toPath(), previous.id());
                    boolean removed = false;
                    if (Files.exists(installed)) {
                        Path quarantined = plugin.getDataFolder().toPath().resolve("module-quarantine")
                            .resolve(previous.id() + "-installed.jar");
                        transaction.move(installed, quarantined);
                        removed = true;
                    }
                    // A module removed from the desired set must not come back on the next boot via
                    // an older staged update. Preserve those bytes separately for recovery too.
                    if (Files.exists(staged)) {
                        Path quarantined = plugin.getDataFolder().toPath().resolve("module-quarantine")
                            .resolve(previous.id() + "-staged.jar");
                        transaction.move(staged, quarantined);
                        removed = true;
                    }
                    if (removed && loadedModuleIds.contains(previous.id())) {
                        if (hotUnloadableModuleIds.contains(previous.id())) rescan = true;
                        else restartRequired.add("module removal: " + previous.id());
                    }
                }
                Path statePart = transaction.part("managed-modules.json");
                managedModules.writeReplacement(modules, statePart);
                transaction.replace(statePart, managedModules.file());
            }
            if (scope.ownsProviders()) {
                List<String> desiredProviders = deps.stream().map(Frames.Dependency::name).toList();
                Path quarantine = plugin.getDataFolder().toPath().resolve("provider-quarantine");
                // Only jars Theatron placed are removed; an adopted one returns to its operator.
                restartRequired.addAll(reconcileManagedProviders(
                    pluginsDir,
                    updateDirectory,
                    quarantine,
                    desiredProviders,
                    managedProviders.installedNames(),
                    transaction));
                forgetAdoptedProviders(updateDirectory, quarantine, desiredProviders, transaction);
                List<ManagedProviderState.Entry> desiredEntries = new ArrayList<>();
                for (Frames.Dependency dep : deps) {
                    if (optionalFailures.containsKey(dep.name())) {
                        // Nothing changed on disk for it: its ledger entry stays exactly as it was.
                        ManagedProviderState.Entry unchanged = managedProviders.entry(dep.name());
                        if (unchanged != null) desiredEntries.add(unchanged);
                    } else if (providerEntries.containsKey(dep.name())) {
                        ManagedProviderState.Entry entry = providerEntries.get(dep.name());
                        if (entry != null) desiredEntries.add(entry);
                    } else if (explicitlyManaged.contains(dep.name())) {
                        desiredEntries.add(installedEntry(dep, managedProviders.entry(dep.name()), null, null));
                    }
                }
                Path providerStatePart = transaction.part("managed-providers.json");
                managedProviders.writeReplacement(desiredEntries, pluginsDir, providerStatePart);
                transaction.replace(providerStatePart, managedProviders.file());
            }
            transaction.commit();
            if (scope.ownsModules()) managedModules.reload();
            if (scope.ownsProviders()) managedProviders.reload();
            lastFailures = List.of();
            stagedModules = List.copyOf(restartRequired);
            if (plan != null) publishCommit(new ManagedProviders.PlanCommit(
                plan.document(), restartPending || !restartRequired.isEmpty(), optionalFailures));
        } catch (Exception batchFailure) {
            boolean unchanged = transaction.rollback();
            failures.add("module state");
            installationState = unchanged ? "failed" : "failed-rollback";
            lastFailures = List.copyOf(failures);
            log.log(Level.WARNING, "[Theatron] Module batch could not be committed; rolled back.", batchFailure);
            announceFailure(failures, unchanged);
            completion.accept(false);
            return;
        } finally {
            progress.close();
            transaction.cleanup();
        }
        // Paper cannot discover a freshly installed provider until restart. In a mixed batch,
        // rescanning modules now would manufacture "missing provider" failures and contradict the
        // correct restart-required outcome. Load the entire coordinated set together on next boot.
        if (!restartRequired.isEmpty() || restartPending) {
            restartPending = true;
            installationState = "restart-required";
            if (!restartRequired.isEmpty()) announceRestart(restartRequired);
            completion.accept(true);
            return;
        }
        if (rescan || scope.ownsModules()) {
            installationState = "validating";
            plugin.getServer().getScheduler().runTask(plugin, () -> {
                rescanModules.accept(() -> {
                    Bukkit.getOnlinePlayers().forEach(org.bukkit.entity.Player::updateCommands);
                    List<ModuleManager.ProviderEvidence> refreshedEvidence =
                        List.copyOf(currentProviderEvidence.get());
                    plugin.getServer().getScheduler().runTaskAsynchronously(plugin, () -> {
                        List<ProviderResolution> refreshed = resolveProviders(
                            deps, modules, scope, refreshedEvidence, pluginsDir, updateDirectory);
                        if (!providerHealth.replace(connectionGeneration, refreshed)) return;
                        plugin.getServer().getScheduler().runTask(plugin, () -> finishValidation(
                            activeModuleCount, moduleFailures, providerScopedModuleFailures, completion,
                            connectionGeneration));
                    });
                });
            });
            return;
        }
        installationState = aggregateReadyState(false);
        completion.accept(true);
    }

    private void finishValidation(
        Supplier<Integer> activeModuleCount,
        Supplier<java.util.Map<String, String>> moduleFailures,
        Supplier<Set<String>> providerScopedModuleFailures,
        Consumer<Boolean> completion,
        long connectionGeneration
    ) {
        if (!providerHealth.owns(connectionGeneration)) return;
        java.util.Map<String, String> runtimeFailures = moduleFailures.get();
        // A module that cannot run because of its provider (an incompatible or disabled Citizens),
        // or because a module it requires could not for that reason, degrades the installation;
        // it never fails the batch the other modules arrived in.
        Set<String> providerScopedFailures = new java.util.TreeSet<>(providerScopedModuleFailures.get());
        providerHealth.snapshot().stream()
            .filter(resolution -> resolution.state() == ProviderResolution.State.INCOMPATIBLE)
            .forEach(resolution -> providerScopedFailures.addAll(resolution.affectedModules()));
        providerScopedFailures.retainAll(runtimeFailures.keySet());
        java.util.Map<String, String> blockingFailures = runtimeFailures.entrySet().stream()
            .filter(entry -> !providerScopedFailures.contains(entry.getKey()))
            .collect(java.util.stream.Collectors.toMap(
                java.util.Map.Entry::getKey, java.util.Map.Entry::getValue));
        if (!blockingFailures.isEmpty()) {
            List<String> named = blockingFailures.entrySet().stream()
                .map(entry -> "module " + entry.getKey() + " (" + entry.getValue() + ")")
                .toList();
            installationState = "failed";
            lastFailures = named;
            // The extension installer re-provisions an unchanged lock every 30 s while it stays
            // blocked; the same failure of the same plan is announced once, again only when it changes.
            if (runtimeAnnouncements.changed(planHash + " failed " + named)) announceRuntimeFailure(named);
            completion.accept(false);
            return;
        }
        installationState = aggregateReadyState(!providerScopedFailures.isEmpty());
        lastFailures = List.of();
        if (runtimeAnnouncements.changed(planHash + " " + installationState + " " + providerScopedFailures)) {
            // Provider diagnostics stay in the console and /theatron status, never in chat (ADR-0086).
            if (!providerScopedFailures.isEmpty()) out.warn(Branding.warn(
                "Unavailable until their provider works: " + String.join(", ", providerScopedFailures)
                    + ". Check /theatron status."));
            OpsNotice.toOnlineAdmins(plugin, Branding.ok(
                "Theatron is ready · " + activeModuleCount.get() + " active modules."));
        }
        completion.accept(true);
    }

    /** Remembers the last announced outcome so a repeated, unchanged one stays quiet. */
    static final class AnnouncementGate {
        private String last;

        synchronized boolean changed(String outcome) {
            if (outcome.equals(last)) return false;
            last = outcome;
            return true;
        }
    }

    private List<ProviderResolution> resolveProviders(
        List<Frames.Dependency> dependencies,
        List<Frames.ModuleRelease> modules,
        Scope scope,
        List<ModuleManager.ProviderEvidence> evidence,
        Path pluginsDir,
        Path updateDirectory
    ) {
        var recommendations = new java.util.HashMap<String, Frames.Dependency>();
        for (Frames.Dependency dependency : dependencies) {
            for (String capability : dependency.providesCapabilities()) {
                recommendations.put(capability, dependency);
            }
        }
        var requirements = new java.util.TreeMap<String, RequirementOwner>();
        // A local checkout's notice lists no modules: the loaded ones say what they require.
        if (scope == Scope.PROVIDERS) {
            for (ModuleManager.ProviderEvidence observed : evidence) {
                requirements.merge(observed.requirement().capability(),
                    new RequirementOwner(observed.moduleIds(), observed.requirement()),
                    RequirementOwner::merge);
            }
        }
        for (Frames.ModuleRelease module : modules) {
            for (var requirement : module.requiresProviders()) {
                requirements.merge(requirement.capability(),
                    new RequirementOwner(List.of(module.id()), requirement),
                    RequirementOwner::merge);
            }
        }
        List<ProviderResolution> resolved = new ArrayList<>();
        ProviderResolver resolver = new ProviderResolver(pluginsDir, updateDirectory);
        for (RequirementOwner owner : requirements.values()) {
            Frames.Dependency recommendation = recommendations.get(owner.requirement().capability());
            if (recommendation == null) continue;
            List<com.apeyron.theatron.plugin.provider.ProviderRuntimeCandidate> candidates = evidence.stream()
                .filter(item -> item.requirement().capability().equals(owner.requirement().capability()))
                .map(ModuleManager.ProviderEvidence::candidate)
                .toList();
            try {
                resolved.add(resolver.resolve(owner.requirement(), recommendation, candidates,
                    managedProviders.names(), owner.moduleIds().getFirst(), Instant.now())
                    .withAffectedModules(owner.moduleIds()));
            } catch (Exception failure) {
                resolved.add(new ProviderResolution(
                    owner.requirement().capability(), ProviderResolution.State.INCOMPATIBLE,
                    candidates.isEmpty() ? null : candidates.getFirst().name(),
                    candidates.isEmpty() ? null : candidates.getFirst().version(), null, Instant.now(),
                    recommendation.name(), recommendation.version(), owner.moduleIds().getFirst(),
                    ("Provider inspection failed: " + failure.getClass().getSimpleName()).substring(
                        0, Math.min(500, ("Provider inspection failed: " + failure.getClass().getSimpleName()).length())),
                    managedProviders.owns(recommendation.name()), null)
                    .withAffectedModules(owner.moduleIds()));
            }
        }
        return List.copyOf(resolved);
    }

    private String aggregateReadyState(boolean providerScopedModuleFailures) {
        if (providerScopedModuleFailures) return "degraded";
        if (providerHealth.snapshot().stream().anyMatch(
            resolution -> resolution.state() == ProviderResolution.State.INCOMPATIBLE)) return "degraded";
        if (providerHealth.snapshot().stream().anyMatch(
            resolution -> resolution.state() == ProviderResolution.State.UNVERIFIED)) return "ready-with-advisories";
        return "ready";
    }

    /** @return a one-line note when a jar was STAGED (an update awaiting restart), else null. */
    private ProviderOutcome provisionOne(
        Frames.Dependency dep, Path pluginsDir, Path updateDir, String token, int index, int total,
        FileTransaction transaction, Adoption adoption,
        Supplier<Map<String, Map<String, String>>> declaredSeeds
    ) throws Exception {
        String managedName = managedFileName(dep.name());
        Path managed = pluginsDir.resolve(managedName);
        ManagedProviderState.Entry previous = managedProviders.entry(dep.name());

        if (previous != null && previous.adopted()) {
            Path adoptedJar = pluginsDir.resolve(previous.fileName());
            if (Files.isRegularFile(adoptedJar)) {
                return provisionAdopted(dep, previous, adoptedJar,
                    adoption.version(dep.name()).orElse(previous.version()), updateDir, token, index, total,
                    transaction);
            }
            // The operator removed the jar we adopted: nothing is left to adopt, so this is a
            // provider like any other from here on.
            previous = null;
        }
        if (previous == null && adoption.member(dep)) {
            Optional<RunningPlugin> operator = adoption.operatorPlugin(dep.name(), pluginsDir);
            if (operator.isPresent()) {
                log.info("[Theatron] Adopting the operator-installed " + operator.get().jar().getFileName()
                    + " as " + dep.name() + " (Bedrock Support): Theatron now updates it, never downgrades it.");
                ManagedProviderState.Entry adopted = new ManagedProviderState.Entry(
                    dep.name(), operator.get().version(), dep.key(), null, ManagedProviderState.ADOPTED,
                    operator.get().jar().getFileName().toString(), null);
                return provisionAdopted(dep, adopted, operator.get().jar(), operator.get().version(),
                    updateDir, token, index, total, transaction);
            }
        }

        // Respect an operator's OWN install of the same provider — never double, replace or fail on
        // it. A differing build is the operator's choice: the resolver probes it and reports it as
        // `unverified` (sprint 87), so the pin is a support guarantee here, not an install gate.
        Optional<Path> operatorOwned = operatorOwnedProvider(pluginsDir, dep.name(), previous != null);
        if (operatorOwned.isPresent()) {
            boolean certified = VerifiedDownload.sha256Of(operatorOwned.get()).equalsIgnoreCase(dep.sha256());
            log.info("[Theatron] Not provisioning " + dep.name() + ": using the operator-installed "
                + operatorOwned.get().getFileName() + (certified
                    ? ", which matches the certified pin."
                    : ", which differs from the certified pin (unverified); it is left untouched."));
            return ProviderOutcome.operatorOwned();
        }

        if (Files.exists(managed)) {
            ManagedProviderState.Entry entry = installedEntry(dep, previous, null, null);
            // Already ours. Up to date? Then nothing to do (idempotent — a reconnect re-sends pins).
            if (VerifiedDownload.sha256Of(managed).equalsIgnoreCase(dep.sha256())) {
                // A rollback to the running bytes withdraws the update staged for a later pin.
                Path staged = updateDir.resolve(managedName);
                if (Files.isRegularFile(staged)) {
                    transaction.move(staged, plugin.getDataFolder().toPath().resolve("provider-quarantine")
                        .resolve(managedName + "-staged.jar"));
                    return new ProviderOutcome(dep.name() + " " + dep.version() + " (update withdrawn)", entry);
                }
                return new ProviderOutcome(null, entry);
            }
            // Changed pin → stage the new bytes through the update-folder (never overwrite a possibly
            // locked running jar). Applies on the next restart.
            Path target = updateDir.resolve(managedName);
            if (Files.exists(target)
                && VerifiedDownload.sha256Of(target).equalsIgnoreCase(dep.sha256())) {
                return new ProviderOutcome(dep.name() + " " + dep.version(), entry); // staged bytes still require a restart
            }
            Path part = transaction.part(managedName);
            fetch(dep, token, part, index, total);
            transaction.replace(part, target);
            log.info("[Theatron] Staged updated dependency " + dep.name() + " " + dep.version()
                + " -> update/" + managedName + " (sha256 verified).");
            return new ProviderOutcome(dep.name() + " " + dep.version(), entry);
        }

        // New dependency → place directly in plugins/ (nothing is running to lock); loads next restart.
        // A config.yml already there is the operator's, from their own earlier install: it stays
        // theirs. Otherwise only a first placement gets a module's first-install seed (ADR-0147 §7).
        boolean operatorConfiguration = previous == null
            && Files.isRegularFile(pluginsDir.resolve(dep.name()).resolve("config.yml"));
        Map<String, String> seed = previous == null && !operatorConfiguration
            ? declaredSeeds.get().get(dep.name()) : null;
        Path part = transaction.part(managedName);
        fetch(dep, token, part, index, total);
        transaction.replace(part, managed);
        log.info("[Theatron] Provisioned dependency " + dep.name() + " " + dep.version()
            + " -> plugins/" + managedName + " (sha256 verified). Restart to activate.");
        if (operatorConfiguration) {
            log.info("[Theatron] " + dep.name() + " keeps the operator's existing plugins/" + dep.name()
                + "/config.yml: Theatron never writes it.");
        }
        return new ProviderOutcome(dep.name() + " " + dep.version(), installedEntry(dep, previous,
            seed == null ? null : new ManagedProviderState.Seed(seed, false), operatorConfiguration ? true : null));
    }

    /**
     * An adopted provider keeps the operator's filename. Over the operator's own build only a newer
     * pin is staged, through the update folder like our own jars; bytes Theatron staged there for an
     * earlier Set are replaced by any different pin, so a rollback to an older Set applies. An update
     * the operator staged there is theirs and is never replaced.
     */
    private ProviderOutcome provisionAdopted(
        Frames.Dependency dep, ManagedProviderState.Entry adopted, Path jar, String presentVersion,
        Path updateDir, String token, int index, int total, FileTransaction transaction
    ) throws Exception {
        String file = jar.getFileName().toString();
        String presentSha = VerifiedDownload.sha256Of(jar);
        // Only bytes Theatron staged count as Theatron's; the operator's build is always protected.
        boolean theatronBytes = presentSha.equalsIgnoreCase(adopted.sha256());
        ManagedProviderState.Entry current = new ManagedProviderState.Entry(dep.name(), dep.version(),
            dep.key(), dep.sha256(), ManagedProviderState.ADOPTED, file, null);
        Path staged = updateDir.resolve(file);
        boolean stagedExists = Files.isRegularFile(staged);
        String stagedSha = stagedExists ? VerifiedDownload.sha256Of(staged) : null;
        boolean stagedByTheatron = stagedSha != null && stagedSha.equalsIgnoreCase(adopted.sha256());
        Path quarantine = plugin.getDataFolder().toPath().resolve("provider-quarantine").resolve(file + "-staged.jar");
        if (presentSha.equalsIgnoreCase(dep.sha256())) {
            ManagedProviderState.Entry running = new ManagedProviderState.Entry(dep.name(), dep.version(),
                dep.key(), theatronBytes ? presentSha : null, ManagedProviderState.ADOPTED, file, null);
            // A rollback to the running bytes withdraws the update staged for a later Set.
            if (stagedByTheatron) {
                transaction.move(staged, quarantine);
                return new ProviderOutcome(dep.name() + " " + dep.version() + " (update withdrawn)", running);
            }
            return new ProviderOutcome(null, running);
        }
        if (dep.sha256().equalsIgnoreCase(stagedSha)) {
            if (!theatronBytes) backUpOperatorJar(jar, presentVersion, presentSha);
            return new ProviderOutcome(dep.name() + " " + dep.version() + " (adopted)", current);
        }
        if (!ProviderVersions.pinReplaces(dep.version(), presentVersion, theatronBytes)) {
            log.info("[Theatron] Keeping the adopted " + file + " (" + presentVersion + "): the pinned "
                + dep.name() + " " + dep.version() + " is not newer. It is never downgraded.");
            // An update we staged for an earlier Set must not apply after a rollback to an older one.
            if (stagedByTheatron) transaction.move(staged, quarantine);
            return new ProviderOutcome(null, new ManagedProviderState.Entry(dep.name(), presentVersion,
                dep.key(), null, ManagedProviderState.ADOPTED, file, null));
        }
        if (stagedExists && !stagedByTheatron) {
            log.info("[Theatron] Keeping the operator's own update/" + file + " over the adopted " + file
                + " (" + presentVersion + "): the pinned " + dep.name() + " " + dep.version()
                + " never replaces an update the operator staged.");
            return new ProviderOutcome(null, new ManagedProviderState.Entry(dep.name(), presentVersion,
                dep.key(), null, ManagedProviderState.ADOPTED, file, null));
        }
        if (!theatronBytes) backUpOperatorJar(jar, presentVersion, presentSha);
        Path part = transaction.part(file);
        fetch(dep, token, part, index, total);
        transaction.replace(part, staged);
        log.info("[Theatron] Staged " + dep.name() + " " + dep.version() + " over the adopted " + file
            + " (" + presentVersion + ") -> update/" + file + " (sha256 verified).");
        return new ProviderOutcome(dep.name() + " " + dep.version() + " (adopted)", current);
    }

    /**
     * The operator's own build, copied before a pinned update replaces it at the restart. Each build
     * is kept once, under its sha256, with its own filename, and never pruned: it is the operator's
     * way back. Without the copy the update is not staged.
     */
    private void backUpOperatorJar(Path jar, String version, String sha256) throws Exception {
        Path folder = plugin.getDataFolder().toPath().resolve("provider-backup")
            .resolve(sha256.substring(0, 12).toLowerCase(Locale.ROOT));
        Path backup = folder.resolve(jar.getFileName());
        if (Files.isRegularFile(backup) && VerifiedDownload.sha256Of(backup).equalsIgnoreCase(sha256)) return;
        Files.createDirectories(folder);
        Path part = folder.resolve(jar.getFileName() + ".part");
        Files.copy(jar, part, StandardCopyOption.REPLACE_EXISTING);
        Files.move(part, backup, StandardCopyOption.REPLACE_EXISTING);
        log.info("[Theatron] Kept a copy of the operator's " + jar.getFileName() + " (" + version + ") in plugins/"
            + plugin.getDataFolder().getName() + "/provider-backup/" + folder.getFileName() + "/ before updating it.");
    }

    /**
     * Adopted providers the plan no longer wants return to their operator: the ledger forgets them
     * and their jar stays. Only an update Theatron staged over one, not yet applied, is withdrawn.
     */
    private void forgetAdoptedProviders(
        Path updateDir, Path quarantineDir, List<String> desiredProviderNames, FileTransaction transaction
    ) throws Exception {
        for (ManagedProviderState.Entry entry : managedProviders.snapshot().values()) {
            if (!entry.adopted() || desiredProviderNames.contains(entry.name())) continue;
            Path staged = updateDir.resolve(entry.fileName());
            if (entry.sha256() != null && Files.isRegularFile(staged)
                && VerifiedDownload.sha256Of(staged).equalsIgnoreCase(entry.sha256())) {
                transaction.move(staged, quarantineDir.resolve(entry.fileName() + "-staged.jar"));
            }
            log.info("[Theatron] " + entry.name() + " is no longer managed; the operator's "
                + entry.fileName() + " stays in place.");
        }
    }

    private static ManagedProviderState.Entry installedEntry(
        Frames.Dependency dep, ManagedProviderState.Entry previous, ManagedProviderState.Seed firstSeed,
        Boolean firstOperatorConfiguration
    ) {
        boolean carried = previous != null && !previous.adopted();
        return new ManagedProviderState.Entry(dep.name(), dep.version(), dep.key(), dep.sha256(),
            ManagedProviderState.INSTALLED, null, carried ? previous.seed() : firstSeed,
            carried ? previous.operatorConfiguration() : firstOperatorConfiguration);
    }

    private Map<String, Map<String, String>> declaredSeeds(List<Path> batchModuleJars) {
        List<Path> jars = new ArrayList<>(batchModuleJars);
        Path dataDir = plugin.getDataFolder().toPath();
        for (Path directory : List.of(dataDir.resolve("module-updates"), dataDir.resolve("modules"))) {
            if (!Files.isDirectory(directory)) continue;
            try (Stream<Path> files = Files.list(directory)) {
                files.filter(path -> path.getFileName().toString().endsWith(".jar")).sorted().forEach(jars::add);
            } catch (Exception ignored) {
                // An unreadable folder declares no seed; the provider is still installed.
            }
        }
        return ProviderSeedDeclarations.read(jars);
    }

    /** Adoption is on only while the plan carries a Bedrock Provider Set (ADR-0147 §4). */
    record Adoption(boolean enabled, List<RunningPlugin> running) {
        static final Adoption NONE = new Adoption(false, List.of());

        boolean member(Frames.Dependency dep) {
            return enabled && Frames.BEDROCK_SET_MEMBER_KEY.matcher(dep.key()).find();
        }

        /** The enabled plugin of this name running from an operator's own jar in {@code pluginsDir}. */
        Optional<RunningPlugin> operatorPlugin(String name, Path pluginsDir) {
            Path directory = pluginsDir.toAbsolutePath().normalize();
            return running.stream()
                .filter(RunningPlugin::enabled)
                .filter(candidate -> candidate.name().equalsIgnoreCase(name) && candidate.jar() != null)
                .filter(candidate -> directory.equals(candidate.jar().toAbsolutePath().normalize().getParent()))
                .filter(candidate -> !candidate.jar().getFileName().toString().equals(managedFileName(name)))
                .findFirst();
        }

        Optional<String> version(String name) {
            return running.stream().filter(candidate -> candidate.name().equalsIgnoreCase(name))
                .map(RunningPlugin::version).findFirst();
        }
    }

    static List<RunningPlugin> observeRunningPlugins(Plugin[] plugins) {
        List<RunningPlugin> observed = new ArrayList<>();
        for (Plugin candidate : plugins) {
            Path jar = null;
            try {
                var source = candidate.getClass().getProtectionDomain().getCodeSource();
                if (source != null && source.getLocation() != null) jar = Path.of(source.getLocation().toURI());
            } catch (Exception ignored) {
                // Without a jar path the plugin cannot be adopted; it stays operator-owned.
            }
            observed.add(new RunningPlugin(candidate.getName(), candidate.getPluginMeta().getVersion(),
                candidate.isEnabled(), jar));
        }
        return List.copyOf(observed);
    }

    private static String failureReason(Exception failure) {
        String message = failure.getMessage();
        String reason = message == null || message.isBlank() ? failure.getClass().getSimpleName() : message;
        return reason.length() > 200 ? reason.substring(0, 200) : reason;
    }

    private record ProviderOutcome(String restartNote, ManagedProviderState.Entry entry) {
        static ProviderOutcome operatorOwned() { return new ProviderOutcome(null, null); }

        boolean managed() { return entry != null; }
    }
    private record RequirementOwner(
        List<String> moduleIds,
        com.apeyron.theatron.api.provider.ProviderRequirement requirement
    ) {
        private RequirementOwner merge(RequirementOwner other) {
            if (!requirement.equals(other.requirement)) {
                throw new IllegalArgumentException(
                    "Runtime modules declare conflicting requirements for " + requirement.capability());
            }
            List<String> combined = new ArrayList<>(moduleIds);
            combined.addAll(other.moduleIds);
            return new RequirementOwner(combined.stream().distinct().sorted().toList(), requirement);
        }
    }

    /** A provider pin's bytes: from its allowlisted upstream when it names one, else the mirror. */
    private void fetch(Frames.Dependency dep, String token, Path part, int index, int total) throws Exception {
        if (dep.upstreamUrl() == null) {
            download(dep.name(), dep.key(), dep.sha256(), token, part, index, total);
            return;
        }
        URI upstream = upstreamUri(dep.upstreamUrl());
        transfer(dep.name(), HttpRequest.newBuilder(upstream).timeout(REQUEST_TIMEOUT).GET().build(),
            dep.sha256(), part, index, total);
    }

    /** Refuses, before any connection, an upstream URL that is not HTTPS on an allowlisted host. */
    static URI upstreamUri(String url) throws java.io.IOException {
        URI uri;
        try {
            uri = new URI(url);
        } catch (java.net.URISyntaxException malformed) {
            throw new java.io.IOException("Refusing a malformed upstream URL");
        }
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getUserInfo() != null
            || (uri.getPort() != -1 && uri.getPort() != 443) || !UPSTREAM_HOSTS.contains(host)) {
            throw new java.io.IOException("Refusing upstream download from " + (host.isEmpty() ? "?" : host)
                + ": only HTTPS on " + new java.util.TreeSet<>(UPSTREAM_HOSTS) + " is allowed");
        }
        return uri;
    }

    /** Resolve the pin's presigned URL via the installation-proof endpoint, then download + verify. */
    private void download(
        String label, String key, String sha256, String token, Path part, int index, int total
    ) throws Exception {
        String presigned = resolveDownloadUrl(key, token);
        if (presigned == null) {
            throw new java.io.IOException("Could not resolve a download URL for " + label);
        }
        HttpRequest request = HttpRequest.newBuilder(URI.create(presigned))
            .timeout(REQUEST_TIMEOUT)
            .GET()
            .build();
        transfer(label, request, sha256, part, index, total);
    }

    private void transfer(
        String label, HttpRequest request, String sha256, Path part, int index, int total
    ) throws Exception {
        progress.begin(index, total, label);
        int[] lastLogged = {-10};
        boolean ok = VerifiedDownload.fetch(http, request, part, sha256, (read, length) -> {
            progress.update(read, length);
            if (length <= 0) return;
            int percent = (int) Math.min(100, read * 100 / length);
            if (percent < lastLogged[0] + 10 && percent != 100) return;
            lastLogged[0] = percent;
            log.info("[Theatron] Installazione " + index + "/" + total + " · " + label
                + " · " + percent + "%");
        });
        if (!ok) {
            throw new java.io.IOException("Artifact " + label
                + " failed download or SHA-256 verification");
        }
    }

    private ModuleOutcome provisionModule(
        Frames.ModuleRelease module, boolean loaded, String token, int index, int total,
        FileTransaction transaction
    ) throws Exception {
        Path dataDir = plugin.getDataFolder().toPath();
        Path target = modulePath(dataDir, module.id());
        if (Files.exists(target) && !managedModules.owns(module.id())) {
            throw new java.io.IOException("Refusing to overwrite operator-installed module " + target);
        }
        if (loaded && !managedModules.owns(module.id()) && !Files.exists(target)) {
            throw new java.io.IOException("Refusing to duplicate operator-loaded module " + module.id());
        }
        if (Files.exists(target) && VerifiedDownload.sha256Of(target).equalsIgnoreCase(module.sha256())) {
            return new ModuleOutcome(false, null, target);
        }

        Path destination = loaded ? stagedModulePath(dataDir, module.id()) : target;
        if (Files.exists(destination)
            && VerifiedDownload.sha256Of(destination).equalsIgnoreCase(module.sha256())) {
            return loaded
                ? new ModuleOutcome(false, "module " + module.id() + " " + module.version(), destination)
                : new ModuleOutcome(false, null, destination);
        }
        Path part = transaction.part(moduleFileName(module.id()));
        download(module.id(), module.key(), module.sha256(), token, part, index, total);
        transaction.replace(part, destination);
        if (loaded) {
            log.info("[Theatron] Staged module update " + module.id() + " " + module.version()
                + " for the next restart (sha256 verified).");
            return new ModuleOutcome(false, "module " + module.id() + " " + module.version(), part);
        }
        log.info("[Theatron] Installed module " + module.id() + " " + module.version()
            + " -> modules/" + destination.getFileName() + " (sha256 verified).");
        return new ModuleOutcome(true, null, part);
    }

    /** {@code bytes}: where this batch's verified module jar can be read before the commit. */
    private record ModuleOutcome(boolean rescan, String restartNote, Path bytes) {}

    /** GET the installation-proof-guarded endpoint; returns the {@code url}, or null on any failure. */
    private String resolveDownloadUrl(String key, String token) throws Exception {
        InstallationProofSigner signer = installationProofSigner.get().orElseThrow(() ->
            new java.io.IOException("Installation proof is unavailable for dependency download"));
        HttpRequest request = dependencyDownloadUrlRequest(engineUrl.get(), key, token, signer);
        HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() != 200) {
            log.warning("[Theatron] download-url for " + key + " answered HTTP " + response.statusCode());
            return null;
        }
        // A 200 whose body is not a JSON object (an HTML error page from a proxy, a truncated reply)
        // must degrade to the clean "could not resolve" path, not throw a parse stack trace.
        var parsed = JsonParser.parseString(response.body());
        if (!parsed.isJsonObject()) return null;
        return Frames.string(parsed.getAsJsonObject(), "url", null);
    }

    static HttpRequest dependencyDownloadUrlRequest(
        String engineUrl,
        String key,
        String token,
        InstallationProofSigner signer
    ) {
        String path = "/api/gateway/dependencies/download-url?key="
            + URLEncoder.encode(key, StandardCharsets.UTF_8);
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(engineUrl + path))
            .timeout(RESOLVE_TIMEOUT)
            .header("Authorization", "Bearer " + token)
            .GET();
        signer.proofHeaders("GET", path, EMPTY_BODY).forEach(builder::header);
        return builder.build();
    }

    /**
     * A jar the operator installed themselves that appears to provide this dependency.
     *
     * <p>Matches the dependency name at a FILENAME BOUNDARY — {@code Vault.jar}, {@code Vault-1.7.jar},
     * {@code Vault_x.jar} — not a loose substring, so {@code GriefPreventionVaultHook.jar} does not
     * masquerade as Vault and suppress a genuinely-missing provider. A jar's release filename normally
     * leads with the plugin name; a repackaged jar that hides it is a rare case Paper's own duplicate-
     * load check still catches.
     */
    /**
     * The provider jar Theatron must leave alone, if any: a managed-looking filename the ownership
     * ledger does not claim, or — once Theatron's own file is gone — the operator's copy, even when a
     * stale ledger entry still claims the provider (the operator replaced our jar with theirs).
     */
    static Optional<Path> operatorOwnedProvider(Path pluginsDir, String depName, boolean owned) throws Exception {
        String managedName = managedFileName(depName);
        Path managed = pluginsDir.resolve(managedName);
        if (Files.exists(managed)) return owned ? Optional.empty() : Optional.of(managed);
        return operatorCopy(pluginsDir, depName, managedName);
    }

    private static Optional<Path> operatorCopy(Path pluginsDir, String depName, String managedName) throws Exception {
        String name = depName.toLowerCase(Locale.ROOT);
        try (Stream<Path> files = Files.list(pluginsDir)) {
            return files.filter(p -> {
                String fn = p.getFileName().toString();
                if (fn.equals(managedName)) return false;
                String lower = fn.toLowerCase(Locale.ROOT);
                if (!lower.endsWith(".jar")) return false;
                String stem = lower.substring(0, lower.length() - ".jar".length());
                return stem.equals(name)
                    || stem.startsWith(name + "-")
                    || stem.startsWith(name + "_")
                    || stem.startsWith(name + ".")
                    || stem.startsWith(name + " ");
            }).findFirst();
        }
    }

    /** A stable Theatron-managed filename per dependency, so "installed" is a file check. */
    static String managedFileName(String depName) {
        String slug = depName.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9.-]", "-");
        if (slug.equals("citizens")) slug = "npc";
        return "theatron-provider-" + slug + ".jar";
    }

    static String moduleFileName(String moduleId) {
        return "theatron-" + moduleId + ".jar";
    }

    static Path modulePath(Path dataDir, String moduleId) {
        return dataDir.resolve("modules").resolve(moduleFileName(moduleId));
    }

    static Path stagedModulePath(Path dataDir, String moduleId) {
        return dataDir.resolve("module-updates").resolve(moduleFileName(moduleId));
    }

    /**
     * Remove provider jars previously installed by Theatron when a notice that owns the providers (a
     * complete plan, or a local checkout's pins) no longer wants them. Provider plugins are never hot-unloaded: both the active and Paper-staged copy are
     * quarantined transactionally and the caller reports that a restart is required. Operator-owned
     * jars do not use the {@code theatron-provider-} prefix and are therefore outside this seam.
     */
    static List<String> reconcileManagedProviders(
        Path pluginsDir,
        Path updateDir,
        Path quarantineDir,
        List<String> desiredProviderNames,
        Set<String> ownedProviderNames,
        FileTransaction transaction
    ) throws Exception {
        Set<String> desiredFiles = desiredProviderNames.stream()
            .map(Provisioner::managedFileName)
            .collect(java.util.stream.Collectors.toSet());
        Set<String> candidates = ownedProviderNames.stream()
            .map(Provisioner::managedFileName)
            .collect(java.util.stream.Collectors.toCollection(java.util.TreeSet::new));

        List<String> notes = new ArrayList<>();
        for (String fileName : candidates) {
            if (desiredFiles.contains(fileName)) continue;
            // Permission data remains live and provider-owned when Theatron management is disabled.
            // Removing this jar would change runtime authorization and strand the provider's data.
            if (fileName.equals(managedFileName("LuckPerms"))) continue;
            Path installed = pluginsDir.resolve(fileName);
            Path staged = updateDir.resolve(fileName);
            String stem = fileName.substring(
                "theatron-provider-".length(), fileName.length() - ".jar".length());
            if (Files.exists(installed)) {
                transaction.move(installed,
                    quarantineDir.resolve("theatron-provider-" + stem + "-installed.jar"));
            }
            if (Files.exists(staged)) {
                transaction.move(staged,
                    quarantineDir.resolve("theatron-provider-" + stem + "-staged.jar"));
            }
            notes.add("provider removal: " + stem);
        }
        return notes;
    }

    /** Apply verified module updates before ModuleManager opens any module classloader. */
    public static void applyStagedModules(Plugin plugin) {
        Path staging = plugin.getDataFolder().toPath().resolve("module-updates");
        if (!Files.isDirectory(staging)) return;
        try (Stream<Path> files = Files.list(staging)) {
            files.filter(path -> path.getFileName().toString().endsWith(".jar")).forEach(path -> {
                try {
                    Path target = plugin.getDataFolder().toPath().resolve("modules")
                        .resolve(path.getFileName());
                    Files.createDirectories(target.getParent());
                    Files.move(path, target, StandardCopyOption.REPLACE_EXISTING);
                    plugin.getLogger().info("[Theatron] Applied staged module " + path.getFileName());
                } catch (Exception e) {
                    plugin.getLogger().log(Level.WARNING,
                        "[Theatron] Could not apply staged module " + path.getFileName(), e);
                }
            });
        } catch (Exception e) {
            plugin.getLogger().log(Level.WARNING, "[Theatron] Could not inspect staged modules", e);
        }
    }

    /**
     * Applies the system properties of every pending first-install seed. Called from the kernel's
     * {@code onEnable}, before any provider plugin starts; the ledger was read in the constructor.
     */
    public void applyProviderSeeds() {
        managedProviders.pendingSeedProperties().forEach((property, value) -> {
            if (System.getProperty(property) != null) return;
            System.setProperty(property, value);
            log.info("[Theatron] First-install seed: set " + property + "=" + value + " for this boot.");
        });
    }

    /** The ledger as Runtime Modules see it (ADR-0147). */
    public ManagedProviders managedProvidersView() {
        return new ManagedProviders() {
            @Override
            public Optional<Origin> origin(String providerName) {
                ManagedProviderState.Entry entry = managedProviders.entry(providerName);
                if (entry == null) return Optional.empty();
                return Optional.of(entry.adopted() ? Origin.ADOPTED : Origin.INSTALLED);
            }

            @Override
            public boolean ownsConfiguration(String providerName) {
                ManagedProviderState.Entry entry = managedProviders.entry(providerName);
                return entry != null && entry.ownsConfiguration();
            }

            @Override
            public boolean seedPending(String providerName) {
                ManagedProviderState.Entry entry = managedProviders.entry(providerName);
                return entry != null && entry.seedPending();
            }

            @Override
            public CompletableFuture<Void> completeSeed(String providerName) {
                return CompletableFuture.runAsync(() -> completeProviderSeed(providerName), ioPool);
            }

            @Override
            public Registration onPlanCommitted(java.util.function.Consumer<PlanCommit> listener) {
                commitListeners.add(listener);
                PlanCommit latest = lastCommit;
                if (latest != null) listener.accept(latest);
                return () -> commitListeners.remove(listener);
            }
        };
    }

    /** Serialized with {@link #provisionAll}, so a batch never rewrites the ledger over a completed seed. */
    private synchronized void completeProviderSeed(String providerName) {
        ManagedProviderState.Entry entry = managedProviders.entry(providerName);
        try {
            if (!managedProviders.completeSeed(providerName)) return;
        } catch (Exception failure) {
            throw new java.util.concurrent.CompletionException(failure);
        }
        entry.seed().systemProperties().forEach((property, value) -> {
            if (value.equals(System.getProperty(property))) System.clearProperty(property);
        });
        log.info("[Theatron] First-install seed for " + providerName + " is done; it never runs again.");
    }

    private void publishCommit(ManagedProviders.PlanCommit commit) {
        lastCommit = commit;
        for (var listener : commitListeners) {
            try {
                listener.accept(commit);
            } catch (RuntimeException failure) {
                log.log(Level.WARNING, "[Theatron] A plan listener failed.", failure);
            }
        }
    }

    public String installationState() {
        return installationState;
    }

    public List<String> lastFailures() {
        return lastFailures;
    }

    public String planHash() { return planHash; }

    public int desiredModuleCount() { return desiredModuleCount; }

    public int installedModuleCount() { return managedModules.snapshot().size(); }

    public List<String> stagedModules() {
        return stagedModules;
    }

    public List<ProviderResolution> providerResolutions() {
        return providerHealth.snapshot();
    }

    public List<Frames.ProviderHealth> providerHealth() {
        return providerHealth.snapshot().stream().map(ProviderResolution::health).toList();
    }

    private void announceFailure(List<String> failures, boolean unchanged) {
        List<Component> messages = failureMessages(failures, unchanged);
        messages.forEach(out::error);
        OpsNotice.toOnlineAdmins(plugin, messages);
    }

    private void announceRuntimeFailure(List<String> failures) {
        List<Component> messages = runtimeFailureMessages(failures);
        messages.forEach(out::error);
        OpsNotice.toOnlineAdmins(plugin, messages);
    }

    static List<Component> failureMessages(List<String> failures, boolean unchanged) {
        List<Component> messages = new ArrayList<>();
        messages.add(Branding.fail("Installation did not complete"));
        failures.forEach(failure -> messages.add(ChatPresentation.listItem(
            ChatPresentation.Tone.ERROR, "Failed artifact", failure)));
        messages.add(Branding.hint(unchanged
            ? "The previous installation remains unchanged."
            : "Recovery is incomplete. Do not restart; check the console now."));
        return List.copyOf(messages);
    }

    static List<Component> runtimeFailureMessages(List<String> failures) {
        List<Component> messages = new ArrayList<>();
        messages.add(Branding.fail("Downloaded modules could not be activated"));
        failures.forEach(failure -> messages.add(ChatPresentation.listItem(
            ChatPresentation.Tone.ERROR, "Runtime failure", failure)));
        messages.add(Branding.hint("Check the console and /theatron status."));
        return List.copyOf(messages);
    }

    /** Small rollback journal: executable files become visible only as one successful batch. */
    static final class FileTransaction {
        private final Path work;
        private final List<Operation> pending = new ArrayList<>();
        private final List<Change> changes = new ArrayList<>();
        private int sequence;

        private record Change(Path target, Path previousTarget, Path restoreSource) {}
        private record Operation(Path source, Path target, boolean restoreSource) {}

        FileTransaction(Path dataDir) {
            this.work = dataDir.resolve(WORK_DIR).resolve("tx-" + UUID.randomUUID());
        }

        Path part(String name) throws Exception {
            Files.createDirectories(work);
            return work.resolve((sequence++) + "-" + name + ".part");
        }

        void replace(Path verifiedPart, Path target) throws Exception {
            pending.add(new Operation(verifiedPart, target, false));
        }

        void move(Path source, Path target) throws Exception {
            pending.add(new Operation(source, target, true));
        }

        boolean rollback() {
            boolean restored = true;
            for (int i = changes.size() - 1; i >= 0; i--) {
                Change change = changes.get(i);
                try {
                    if (change.restoreSource() == null) Files.deleteIfExists(change.target());
                    else {
                        Files.createDirectories(change.restoreSource().getParent());
                        Files.move(change.target(), change.restoreSource(), StandardCopyOption.REPLACE_EXISTING);
                    }
                    restorePrevious(change.previousTarget(), change.target());
                } catch (Exception ignored) {
                    restored = false;
                }
            }
            changes.clear();
            pending.clear();
            return restored;
        }

        void commit() throws Exception {
            try {
                for (Operation operation : pending) {
                    Files.createDirectories(operation.target().getParent());
                    Path previous = backup(operation.target());
                    try {
                        Files.move(operation.source(), operation.target(), StandardCopyOption.REPLACE_EXISTING);
                        changes.add(new Change(operation.target(), previous,
                            operation.restoreSource() ? operation.source() : null));
                    } catch (Exception failure) {
                        restorePrevious(previous, operation.target());
                        throw failure;
                    }
                }
            } catch (Exception failure) {
                if (!rollback()) {
                    throw new java.io.IOException("Artifact commit failed and rollback was incomplete", failure);
                }
                throw failure;
            }
            for (Change change : changes) {
                try { if (change.previousTarget() != null) Files.deleteIfExists(change.previousTarget()); }
                catch (Exception ignored) {}
            }
            changes.clear();
            pending.clear();
        }

        void cleanup() {
            if (!Files.exists(work)) return;
            try (Stream<Path> paths = Files.walk(work)) {
                paths.sorted(java.util.Comparator.reverseOrder()).forEach(path -> {
                    try { Files.deleteIfExists(path); } catch (Exception ignored) {}
                });
            } catch (Exception ignored) {}
        }

        private Path backup(Path target) throws Exception {
            if (!Files.exists(target)) return null;
            Files.createDirectories(work);
            Path previous = work.resolve((sequence++) + "-previous-" + target.getFileName());
            Files.move(target, previous, StandardCopyOption.REPLACE_EXISTING);
            return previous;
        }

        private static void restorePrevious(Path previous, Path target) throws Exception {
            if (previous == null || !Files.exists(previous)) return;
            Files.createDirectories(target.getParent());
            Files.move(previous, target, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private void announceRestart(List<String> staged) {
        out.info(Component.empty());
        Branding.consoleBanner().forEach(out::info);
        out.info(Component.empty());
        restartMessages(staged).forEach(out::info);
        out.info(Component.empty());

        // The operator who ran /theatron link never sees the console — tell the online admins too,
        // so "downloaded, restart to apply" actually reaches them (sprint 20).
        OpsNotice.toOnlineAdmins(plugin, restartMessages(staged));
    }

    static List<Component> restartMessages(List<String> staged) {
        List<Component> messages = new ArrayList<>();
        messages.add(Branding.ok("Installed " + staged.size() + " artifact"
            + (staged.size() == 1 ? "" : "s") + " awaiting restart"));
        staged.forEach(artifact -> messages.add(ChatPresentation.listItem(
            ChatPresentation.Tone.WARNING, "Staged artifact", artifact)));
        messages.add(Branding.hint("Restart the server to activate "
            + (staged.size() == 1 ? "it" : "them") + "."));
        return List.copyOf(messages);
    }
}
