package com.apeyron.theatron.plugin.module;

import com.apeyron.theatron.api.*;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerRegistry;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerDescriptor;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.apeyron.theatron.api.provider.ProviderProbePlan;
import com.apeyron.theatron.plugin.provider.ProviderRuntimeCandidate;
import com.apeyron.theatron.plugin.provider.ProviderResolver;
import com.apeyron.theatron.plugin.runtime.RuntimeMaterializerRegistryImpl;
import com.google.gson.JsonObject;
import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.StringReader;
import com.mojang.brigadier.suggestion.Suggestions;
import com.mojang.brigadier.suggestion.SuggestionsBuilder;
import com.mojang.brigadier.tree.CommandNode;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import java.io.*;
import java.net.URLClassLoader;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import java.util.stream.Stream;
import java.util.jar.JarFile;
import java.util.logging.Level;
import org.bukkit.Bukkit;
import org.bukkit.configuration.file.YamlConfiguration;
import org.bukkit.scheduler.BukkitTask;
import org.bukkit.plugin.java.JavaPlugin;

/** Discovers, validates and owns Theatron module lifecycles. */
public final class ModuleManager implements ModuleRegistry, AutoCloseable {
    private static final long DURABLE_SHUTDOWN_SECONDS = 5;
    private static final long DISCOVERY_SHUTDOWN_MILLIS = 100;
    private final JavaPlugin plugin;
    private final String minecraftVersion;
    private final Path providerUpdateDirectory;
    private final Consumer<String> sender;
    @FunctionalInterface
    public interface MapBatchSender {
        boolean send(String replacementKey, List<String> frames, MapBatchDelivery delivery);
    }
    @FunctionalInterface
    interface MainThreadScheduler {
        void execute(Runnable task);
    }

    private final MapBatchSender mapBatchSender;
    private final MainThreadScheduler mainThreadScheduler;
    private final Map<String, LoadedModule> loaded = new LinkedHashMap<>();
    private final Map<String, String> failed = new LinkedHashMap<>();
    /**
     * Failed modules whose only cause is a provider: incompatible, disabled, missing or conflicting,
     * or a required module that failed for that reason. The installation runs degraded without them.
     */
    private final Set<String> providerScopedFailures = new HashSet<>();
    /** The previous batch's failures and summary: a rescan repeating them logs one quiet line. */
    private Map<String, String> previousFailures = Map.of();
    private String previousSummary;
    private final Map<String, String> quarantined = new LinkedHashMap<>();
    private final Set<String> quarantinePending = ConcurrentHashMap.newKeySet();
    private final Map<String, ArrayDeque<Long>> failureWindows = new HashMap<>();
    private final Map<String, ArrayDeque<Long>> slowWindows = new HashMap<>();
    private final Map<String, Long> slowWarningAt = new HashMap<>();
    private final Map<String, Integer> slowCallbacks = new LinkedHashMap<>();
    private final Map<String, List<OwnedFrameHandler>> frameHandlers = new HashMap<>();
    private final CapabilityRegistryImpl capabilities = new CapabilityRegistryImpl();
    private final RuntimeMaterializerRegistryImpl runtimeMaterializers = new RuntimeMaterializerRegistryImpl();
    private final List<OwnedCommand> commandContributions = new CopyOnWriteArrayList<>();
    private final Map<String, ProviderEvidence> providerEvidence = new LinkedHashMap<>();
    private final Map<String, PendingModuleLoad> retiredPreparations = new ConcurrentHashMap<>();
    private final Queue<Runnable> mainThreadRecoveries = new ConcurrentLinkedQueue<>();
    private final Object loadLifecycleLock = new Object();
    private static final int MAX_HEALTH_REPORT_CHARS = 8 * 1024;
    private final Map<String, JsonObject> healthReports = new ConcurrentHashMap<>();
    private volatile com.apeyron.theatron.api.provider.ManagedProviders managedProviders;
    private volatile Runnable discoveryAdmissionObserver = () -> {};
    private volatile Runnable discoveryFilesystemAdmissionObserver = () -> {};
    private volatile Runnable discoveryFilesystemObserver = () -> {};
    private volatile Map<String, String> physicalProviderConflicts = Map.of();
    private volatile LoadBatch activeLoad;
    private volatile boolean closed;
    private final ExecutorService async = Executors.newCachedThreadPool(r -> {
        Thread thread = new Thread(r, "theatron-module-io");
        thread.setDaemon(true);
        return thread;
    });
    private final ExecutorService durableIo = Executors.newFixedThreadPool(2, r -> {
        Thread thread = new Thread(r, "theatron-module-durable-io");
        thread.setDaemon(true);
        return thread;
    });

    public ModuleManager(JavaPlugin plugin, Consumer<String> sender) {
        this(plugin, sender, (ignored, frames, delivery) -> {
            frames.forEach(sender);
            delivery.accepted();
            return true;
        }, task -> plugin.getServer().getScheduler().runTask(plugin, task));
    }

    public ModuleManager(
        JavaPlugin plugin, Consumer<String> sender, MapBatchSender mapBatchSender
    ) {
        this(plugin, sender, mapBatchSender,
            task -> plugin.getServer().getScheduler().runTask(plugin, task));
    }

    ModuleManager(
        JavaPlugin plugin, Consumer<String> sender, MainThreadScheduler mainThreadScheduler
    ) {
        this(plugin, sender, (ignored, frames, delivery) -> {
            frames.forEach(sender);
            delivery.accepted();
            return true;
        }, mainThreadScheduler);
    }

    private ModuleManager(
        JavaPlugin plugin,
        Consumer<String> sender,
        MapBatchSender mapBatchSender,
        MainThreadScheduler mainThreadScheduler
    ) {
        this.plugin = Objects.requireNonNull(plugin);
        this.minecraftVersion = plugin.getServer().getMinecraftVersion();
        this.providerUpdateDirectory = plugin.getServer().getUpdateFolderFile().toPath();
        this.sender = Objects.requireNonNull(sender);
        this.mapBatchSender = Objects.requireNonNull(mapBatchSender);
        this.mainThreadScheduler = Objects.requireNonNull(mainThreadScheduler);
    }

    public void loadAll() {
        loadAll(() -> {});
    }

    public void loadAll(Runnable completion) {
        startLoad(null, completion);
    }

    public void loadAll(Map<String, String> physicalProviderConflicts) {
        loadAll(physicalProviderConflicts, () -> {});
    }

    /** Test/compatibility seam for activating against an already prepared conflict snapshot. */
    public void loadAll(Map<String, String> physicalProviderConflicts, Runnable completion) {
        startLoad(Map.copyOf(physicalProviderConflicts), completion);
    }

    /** Starts an off-main discovery followed by deterministic main-thread module activation. */
    private void startLoad(Map<String, String> suppliedConflicts, Runnable completion) {
        Objects.requireNonNull(completion, "module load completion");
        while (true) {
            drainMainThreadRecoveries();
            LoadBatch next;
            synchronized (loadLifecycleLock) {
                if (closed) return;
                if (!mainThreadRecoveries.isEmpty()) continue;
                LoadBatch current = activeLoad;
                if (current != null) {
                    current.after.add(() -> startLoad(suppliedConflicts, completion));
                    return;
                }
                next = new LoadBatch(completion);
                activeLoad = next;
            }
            next.prepare(suppliedConflicts);
            return;
        }
    }

    private void enqueueMainThreadRecovery(Runnable recovery) {
        synchronized (loadLifecycleLock) {
            if (closed) return;
            mainThreadRecoveries.add(recovery);
        }
        scheduleMainThreadRecoveryDrain();
    }

    private void scheduleMainThreadRecoveryDrain() {
        if (closed) return;
        try {
            mainThreadScheduler.execute(this::drainMainThreadRecoveries);
        } catch (RuntimeException schedulingFailure) {
            if (!closed) plugin.getLogger().log(Level.WARNING,
                "Runtime Module main-thread recovery remains pending", schedulingFailure);
        }
    }

    private void drainMainThreadRecoveries() {
        while (true) {
            Runnable recovery;
            synchronized (loadLifecycleLock) {
                if (closed) {
                    mainThreadRecoveries.clear();
                    return;
                }
                recovery = mainThreadRecoveries.poll();
            }
            if (recovery == null) return;
            try {
                recovery.run();
            } catch (RuntimeException | LinkageError failure) {
                plugin.getLogger().log(Level.WARNING,
                    "Runtime Module main-thread recovery failed", failure);
            }
        }
    }

    private void runLoadCallbacks(Runnable completion, List<Runnable> queued) {
        try {
            completion.run();
        } catch (RuntimeException | LinkageError failure) {
            plugin.getLogger().log(Level.WARNING,
                "Runtime Module load completion callback failed", failure);
        } finally {
            for (Runnable task : queued) {
                try {
                    task.run();
                } catch (RuntimeException | LinkageError failure) {
                    plugin.getLogger().log(Level.WARNING,
                        "Queued Runtime Module rescan could not start", failure);
                }
            }
        }
    }

    private void recoverRejectedDiscovery(RejectedDiscovery rejected) {
        if (closed) return;
        previousFailures = Map.copyOf(failed);
        failed.clear();
        providerScopedFailures.clear();
        failed.put("modules", conciseReason(rejected.failure()));
        plugin.getLogger().log(Level.WARNING,
            "Runtime Module discovery could not return to the main thread", rejected.failure());
        logStartupSummary();
        runLoadCallbacks(rejected.completion(), rejected.queued());
    }

    private PreparedDiscovery discoverCandidates(Map<String, String> suppliedConflicts) {
        Path directory = plugin.getDataFolder().toPath().resolve("modules");
        Map<String, Candidate> candidates = new LinkedHashMap<>();
        List<DiscoveryFailure> failures = new ArrayList<>();
        try { Files.createDirectories(directory); }
        catch (IOException failure) {
            return new PreparedDiscovery(Map.of(), Map.of(), List.of(
                new DiscoveryFailure("modules", failure)), false);
        }
        discoveryFilesystemObserver.run();
        try (var paths = Files.list(directory)) {
            paths.filter(path -> path.getFileName().toString().endsWith(".jar")).sorted().forEach(path -> {
                try {
                    Candidate candidate = new Candidate(
                        path, inspectCompatibleDescriptor(path, minecraftVersion));
                    Candidate previous = candidates.putIfAbsent(candidate.descriptor.id(), candidate);
                    if (previous != null) throw new IllegalArgumentException("Duplicate module id " + candidate.descriptor.id());
                } catch (Exception e) {
                    failures.add(new DiscoveryFailure(path.getFileName().toString(), e));
                }
            });
        } catch (IOException | UncheckedIOException e) {
            Throwable failure = e instanceof UncheckedIOException unchecked
                ? unchecked.getCause()
                : e;
            failures.add(new DiscoveryFailure("modules", failure));
            return new PreparedDiscovery(
                Collections.unmodifiableMap(new LinkedHashMap<>(candidates)),
                Map.of(), List.copyOf(failures), false);
        }
        Map<String, String> conflicts = suppliedConflicts == null
            ? inspectPhysicalProviderConflicts(candidates.values())
            : suppliedConflicts;
        return new PreparedDiscovery(
            Collections.unmodifiableMap(new LinkedHashMap<>(candidates)),
            conflicts, List.copyOf(failures), true);
    }

    private void activateDiscovery(PreparedDiscovery discovery, LoadBatch batch) {
        synchronized (loadLifecycleLock) {
            if (closed || activeLoad != batch || batch.finished) return;
        }
        previousFailures = Map.copyOf(failed);
        failed.clear();
        providerScopedFailures.clear();
        for (DiscoveryFailure failure : discovery.failures()) {
            failed.put(failure.name(), conciseReason(failure.cause()));
            plugin.getLogger().log(Level.SEVERE,
                "Refusing module " + failure.name() + ": " + failure.cause().getMessage(),
                failure.cause());
        }
        if (!discovery.complete()) {
            batch.finish();
            return;
        }
        this.physicalProviderConflicts = discovery.physicalConflicts();
        Map<String, Candidate> candidates = discovery.candidates();
        List<String> removed = new ArrayList<>(loaded.keySet());
        removed.removeAll(candidates.keySet());
        Collections.reverse(removed);
        for (String id : removed) {
            LoadedModule module = loaded.get(id);
            if (module != null && module.descriptor.hotUnload()) unload(id, "removed from active module plan");
        }

        // Evidence produced by a failed/partial load belongs to that completed batch. Preserve
        // evidence owned by live consumers so sibling modules can still share one probe result,
        // but force blocked modules to probe again on this fresh resolution attempt.
        providerEvidence.replaceAll((key, evidence) -> {
            List<String> liveOwners = evidence.moduleIds().stream()
                .filter(moduleId -> loaded.containsKey(moduleId)
                    || retiredPreparations.containsKey(moduleId))
                .toList();
            return liveOwners.isEmpty()
                ? null
                : new ProviderEvidence(liveOwners, evidence.requirement(), evidence.candidate());
        });
        providerEvidence.values().removeIf(Objects::isNull);

        // Existing modules keep their classloader and lifecycle. This makes a rescan safe for
        // newly dropped jars without silently replacing a live module that did not opt into
        // hot-unload.
        Set<String> pending = new LinkedHashSet<>(candidates.keySet());
        pending.removeAll(loaded.keySet());
        pending.removeAll(quarantined.keySet());
        batch.activate(candidates, pending);
    }

    /** Reads only declared provider candidates and Runtime Module descriptors; call off-main. */
    public Map<String, String> inspectPhysicalProviderConflicts() {
        Path directory = plugin.getDataFolder().toPath().resolve("modules");
        if (!Files.isDirectory(directory)) return Map.of();
        List<Candidate> candidates = new ArrayList<>();
        try (var paths = Files.list(directory)) {
            for (Path path : paths.filter(Files::isRegularFile)
                .filter(item -> item.getFileName().toString().endsWith(".jar"))
                .sorted().limit(128).toList()) {
                try {
                    candidates.add(new Candidate(
                        path, inspectCompatibleDescriptor(path, minecraftVersion)));
                } catch (Exception ignored) {
                    // loadAll reports malformed Runtime Modules through its established path.
                }
            }
        } catch (IOException failure) {
            return Map.of();
        }
        return inspectPhysicalProviderConflicts(candidates);
    }

    private Map<String, String> inspectPhysicalProviderConflicts(
        Collection<Candidate> candidates
    ) {
        var requirements = new java.util.TreeMap<String,
            com.apeyron.theatron.api.provider.ProviderRequirement>();
        for (Candidate candidate : candidates) {
            for (var requirement : candidate.descriptor().providerRequirements()) {
                requirements.putIfAbsent(requirement.capability(), requirement);
            }
        }
        ProviderResolver resolver = new ProviderResolver(
            plugin.getDataFolder().toPath().getParent(), providerUpdateDirectory);
        var conflicts = new java.util.TreeMap<String, String>();
        requirements.forEach((capability, requirement) -> resolver
            .physicalConflictReason(requirement)
            .ifPresent(reason -> conflicts.put(capability, reason)));
        return Map.copyOf(conflicts);
    }

    static ModuleDescriptor inspectCompatibleDescriptor(Path path, String minecraftVersion) throws IOException {
        try (JarFile jar = new JarFile(path.toFile())) {
            if (jar.stream().anyMatch(entry -> entry.getName().startsWith("com/apeyron/theatron/api/"))) {
                throw new IllegalArgumentException("module contains its own copy of the Theatron API");
            }
            var entry = jar.getJarEntry("theatron-module.yml");
            if (entry == null) throw new IllegalArgumentException("missing theatron-module.yml");
            try (Reader reader = new InputStreamReader(jar.getInputStream(entry), java.nio.charset.StandardCharsets.UTF_8)) {
                ModuleDescriptor descriptor = ModuleDescriptor.parse(
                    YamlConfiguration.loadConfiguration(reader));
                if (!descriptor.target().equals(com.apeyron.theatron.plugin.BuildIdentity.target())) {
                    throw new IllegalArgumentException(
                        "targets " + descriptor.target() + ", kernel is "
                            + com.apeyron.theatron.plugin.BuildIdentity.target());
                }
                if (!descriptor.supportsMinecraft(minecraftVersion)) {
                    throw new IllegalArgumentException(
                        "supports Minecraft " + descriptor.minecraftVersions()
                            + ", server is " + minecraftVersion);
                }
                return descriptor;
            }
        }
    }

    private String missingPlugin(ModuleDescriptor descriptor) {
        for (String name : descriptor.requiredPlugins()) {
            if (!plugin.getServer().getPluginManager().isPluginEnabled(name)) {
                plugin.getLogger().warning("Module " + descriptor.id() + " requires missing plugin " + name);
                return name;
            }
        }
        return null;
    }

    private void logStartupSummary() {
        String summary = loaded.keySet() + " " + failed;
        if (summary.equals(previousSummary)) {
            plugin.getLogger().fine("Module rescan unchanged — Loaded: " + loaded.size() + " | Failed: " + failed.size());
            return;
        }
        previousSummary = summary;
        plugin.getLogger().info("── Module startup status ──");
        loaded.forEach((id, module) -> plugin.getLogger().info(
            "[LOADED] " + id + " v" + module.descriptor.version()));
        failed.forEach((id, reason) -> plugin.getLogger().severe(
            "[FAILED] " + id + " — " + reason));
        plugin.getLogger().info("Modules — Loaded: " + loaded.size() + " | Failed: " + failed.size());
    }

    private static boolean providerCaused(Throwable error) {
        for (Throwable cause = error; cause != null; cause = cause.getCause() == cause ? null : cause.getCause()) {
            if (cause instanceof ProviderCompatibilityException) return true;
        }
        return false;
    }

    private static String conciseReason(Throwable error) {
        Throwable cause = error;
        while (cause.getCause() != null && cause.getCause() != cause) cause = cause.getCause();
        String message = cause.getMessage();
        return cause.getClass().getSimpleName()
            + (message == null || message.isBlank() ? "" : ": " + message);
    }

    private void beginLoad(Candidate candidate, Consumer<Throwable> completion) {
        try {
            prepareLoad(candidate, completion);
        } catch (Exception | LinkageError failure) {
            completion.accept(failure);
        }
    }

    private void prepareLoad(Candidate candidate, Consumer<Throwable> completion) throws Exception {
        List<String> providerPluginNames = new ArrayList<>(candidate.descriptor.requiredPlugins());
        providerPluginNames.addAll(candidate.descriptor.softPluginDependencies());
        List<org.bukkit.plugin.Plugin> selectedProviders = new ArrayList<>();
        for (var requirement : candidate.descriptor.providerRequirements()) {
            List<org.bukkit.plugin.Plugin> declared = providerCandidates(
                requirement,
                Arrays.asList(plugin.getServer().getPluginManager().getPlugins()));
            List<org.bukkit.plugin.Plugin> enabled = declared.stream()
                .filter(org.bukkit.plugin.Plugin::isEnabled)
                .toList();
            if (enabled.size() > 1) {
                replaceProviderEvidence(
                    candidate.descriptor.id(),
                    requirement,
                    enabled.stream()
                        .map(provider -> runtimeCandidate(provider, ProviderProbeResult.failed(
                            "Multiple enabled candidates satisfy this provider capability.")))
                        .toList());
                throw new ProviderCompatibilityException(requirement.capability(),
                    "multiple enabled candidates; keep only one provider implementation");
            }
            if (enabled.isEmpty()) {
                String reason = declared.isEmpty() ? "provider is missing" : "the detected provider is disabled";
                replaceProviderEvidence(
                    candidate.descriptor.id(),
                    requirement,
                    declared.stream()
                        .map(provider -> runtimeCandidate(provider, ProviderProbeResult.failed(reason)))
                        .toList());
                throw new ProviderCompatibilityException(requirement.capability(), reason);
            }
            selectedProviders.add(enabled.getFirst());
        }
        List<ClassLoader> providerLoaders = Stream.concat(
                providerPluginNames.stream()
                    .map(name -> plugin.getServer().getPluginManager().getPlugin(name))
                    .filter(Objects::nonNull),
                selectedProviders.stream())
            .map(provider -> provider.getClass().getClassLoader())
            .distinct()
            .toList();
        URLClassLoader loader = new ProviderAwareModuleClassLoader(
            candidate.path.toUri().toURL(), plugin.getClass().getClassLoader(), providerLoaders);
        TheatronModule module = null;
        ModuleContextImpl context = null;
        try {
            Class<?> type = Class.forName(candidate.descriptor.mainClass(), true, loader);
            if (!TheatronModule.class.isAssignableFrom(type)) throw new IllegalArgumentException("main class does not implement TheatronModule");
            module = (TheatronModule) type.getDeclaredConstructor().newInstance();
            context = new ModuleContextImpl(plugin, this, candidate.descriptor);
            module.onLoad(context);
            new PendingModuleLoad(candidate, module, context, loader, selectedProviders, completion)
                .advance();
        } catch (Exception | LinkageError e) {
            if (module != null) {
                try { module.onDisable(); }
                catch (Exception | LinkageError cleanupError) {
                    plugin.getLogger().log(Level.WARNING,
                        "Partially loaded module disable failed: " + candidate.descriptor.id(), cleanupError);
                }
            }
            if (context != null) context.close();
            try { loader.close(); } catch (IOException ignored) {}
            throw e;
        }
    }

    private static boolean providerMatches(
        com.apeyron.theatron.api.provider.ProviderRequirement requirement,
        org.bukkit.plugin.Plugin provider
    ) {
        Set<String> accepted = requirement.candidates().stream()
            .map(value -> value.toLowerCase(Locale.ROOT))
            .collect(java.util.stream.Collectors.toSet());
        var meta = provider.getPluginMeta();
        if (accepted.contains(meta.getName().toLowerCase(Locale.ROOT))) return true;
        return meta.getProvidedPlugins().stream()
            .map(value -> value.toLowerCase(Locale.ROOT))
            .anyMatch(accepted::contains);
    }

    /** Paper aliases are names of one loaded object, not additional provider implementations. */
    static List<org.bukkit.plugin.Plugin> providerCandidates(
        com.apeyron.theatron.api.provider.ProviderRequirement requirement,
        List<org.bukkit.plugin.Plugin> observed
    ) {
        Set<org.bukkit.plugin.Plugin> identities =
            Collections.newSetFromMap(new IdentityHashMap<>());
        List<org.bukkit.plugin.Plugin> candidates = new ArrayList<>();
        for (org.bukkit.plugin.Plugin provider : observed) {
            if (providerMatches(requirement, provider) && identities.add(provider)) {
                candidates.add(provider);
            }
        }
        return List.copyOf(candidates);
    }

    private void replaceProviderEvidence(
        String moduleId,
        com.apeyron.theatron.api.provider.ProviderRequirement requirement,
        List<ProviderRuntimeCandidate> candidates
    ) {
        List<String> affectedModules = providerEvidence.values().stream()
            .filter(evidence -> evidence.requirement().capability().equals(requirement.capability()))
            .flatMap(evidence -> evidence.moduleIds().stream())
            .collect(java.util.stream.Collectors.toCollection(ArrayList::new));
        affectedModules.add(moduleId);
        providerEvidence.entrySet().removeIf(entry ->
            entry.getValue().requirement().capability().equals(requirement.capability()));
        for (ProviderRuntimeCandidate candidate : candidates) {
            providerEvidence.put(
                providerEvidenceKey(requirement.capability(), candidate.instanceId()),
                new ProviderEvidence(affectedModules, requirement, candidate));
        }
    }

    private static String providerEvidenceKey(String capability, String instanceId) {
        return capability + "@" + instanceId;
    }

    private static ProviderRuntimeCandidate runtimeCandidate(
        org.bukkit.plugin.Plugin provider,
        ProviderProbeResult probe
    ) {
        var meta = provider.getPluginMeta();
        return new ProviderRuntimeCandidate(
            providerInstanceId(provider),
            meta.getName(), meta.getProvidedPlugins(), meta.getVersion(), provider.isEnabled(),
            provider.getClass().getClassLoader(), probe, providerSourceJar(provider));
    }

    private static Path providerSourceJar(org.bukkit.plugin.Plugin provider) {
        try {
            var source = provider.getClass().getProtectionDomain().getCodeSource();
            if (source == null || source.getLocation() == null) return null;
            return Path.of(source.getLocation().toURI()).toAbsolutePath().normalize();
        } catch (Exception ignored) {
            return null;
        }
    }

    private static String providerInstanceId(org.bukkit.plugin.Plugin provider) {
        return provider.getPluginMeta().getName() + "@"
            + Integer.toHexString(System.identityHashCode(provider));
    }

    /**
     * A Runtime Module is not itself a Paper plugin, so Paper cannot wire its declared provider
     * dependencies into the module classloader. Delegate only unresolved classes to the exact
     * provider plugin loaders named by the descriptor; kernel/SPI and module classes keep normal
     * parent-first identity.
     */
    private static final class ProviderAwareModuleClassLoader extends URLClassLoader {
        private final List<ClassLoader> providers;

        ProviderAwareModuleClassLoader(java.net.URL module, ClassLoader parent, List<ClassLoader> providers) {
            super(new java.net.URL[] { module }, parent);
            this.providers = List.copyOf(providers);
        }

        @Override
        protected Class<?> loadClass(String name, boolean resolve) throws ClassNotFoundException {
            try {
                return super.loadClass(name, resolve);
            } catch (ClassNotFoundException missing) {
                for (ClassLoader provider : providers) {
                    try { return provider.loadClass(name); }
                    catch (ClassNotFoundException ignored) { }
                }
                throw missing;
            }
        }
    }

    public void dispatch(String type, JsonObject payload) {
        for (OwnedFrameHandler owned : List.copyOf(frameHandlers.getOrDefault(type, List.of()))) {
            if (!loaded.containsKey(owned.moduleId) || quarantinePending.contains(owned.moduleId)) continue;
            try { owned.handler.accept(payload); }
            catch (RuntimeException | LinkageError e) { recordFailure(owned.moduleId, "frame " + type, e); }
        }
    }

    private synchronized void recordFailure(String moduleId, String callback, Throwable error) {
        long now = System.nanoTime();
        long cutoff = now - TimeUnit.SECONDS.toNanos(60);
        ArrayDeque<Long> failures = failureWindows.computeIfAbsent(moduleId, ignored -> new ArrayDeque<>());
        while (!failures.isEmpty() && failures.peekFirst() < cutoff) failures.removeFirst();
        failures.addLast(now);
        LoadedModule module = loaded.get(moduleId);
        String version = module == null ? "unknown" : module.descriptor.version();
        String message = "Module " + moduleId + " v" + version + " failed during " + callback
            + " (" + failures.size() + "/3 in 60s)";
        if (failures.size() == 1) plugin.getLogger().log(Level.WARNING, message, error);
        else plugin.getLogger().warning(message + ": " + conciseReason(error));
        if (failures.size() >= 3) requestQuarantine(
            moduleId, callback + ": " + conciseReason(error));
    }

    private void requestQuarantine(String moduleId, String reason) {
        if (!quarantinePending.add(moduleId)) return;
        Runnable cleanup = () -> {
            quarantinePending.remove(moduleId);
            quarantine(moduleId, reason);
        };
        // During onLoad/onEnable the module is not inserted in `loaded` yet. Deferring preserves
        // a quarantine requested by immediate capability callbacks until load has committed.
        if (Bukkit.isPrimaryThread() && loaded.containsKey(moduleId)) cleanup.run();
        else plugin.getServer().getScheduler().runTask(plugin, cleanup);
    }

    void runCallback(String moduleId, String callback, Runnable task) {
        long started = System.nanoTime();
        try { task.run(); }
        catch (RuntimeException | LinkageError error) { recordFailure(moduleId, callback, error); }
        finally { recordTiming(moduleId, callback, System.nanoTime() - started); }
    }

    void runGuardedCallback(String moduleId, String callback, Runnable task) {
        try { task.run(); }
        catch (RuntimeException | LinkageError error) { recordFailure(moduleId, callback, error); }
    }

    void executeDurable(String moduleId, Runnable task) {
        durableIo.submit(() -> {
            try {
                task.run();
            } catch (RuntimeException | LinkageError failure) {
                plugin.getLogger().log(Level.SEVERE,
                    "Durable module I/O failed after acceptance: " + moduleId, failure);
            }
        });
    }

    <T> T invokeModuleCallback(
        String moduleId,
        String callback,
        java.util.concurrent.Callable<T> invocation
    ) throws Exception {
        long started = System.nanoTime();
        try {
            return invocation.call();
        } catch (RuntimeException | LinkageError error) {
            recordFailure(moduleId, callback, error);
            throw error;
        } catch (Exception error) {
            recordFailure(moduleId, callback, new RuntimeException(error));
            throw error;
        } finally {
            if (Bukkit.isPrimaryThread()) {
                recordTiming(moduleId, callback, System.nanoTime() - started);
            }
        }
    }

    void runIsolatedCallback(String moduleId, String callback, Runnable invocation) {
        try {
            invokeModuleCallback(moduleId, callback, () -> {
                invocation.run();
                return null;
            });
        } catch (Exception | LinkageError ignored) {
            // Attribution/quarantine already happened in invokeModuleCallback. Event and command
            // callbacks are containment boundaries: one module must not abort sibling dispatch.
        }
    }

    private void recordTiming(String moduleId, String callback, long elapsedNanos) {
        if (elapsedNanos <= TimeUnit.MILLISECONDS.toNanos(2)) return;
        long now = System.nanoTime();
        String key = moduleId + ":" + callback;
        ArrayDeque<Long> samples = slowWindows.computeIfAbsent(key, ignored -> new ArrayDeque<>());
        long cutoff = now - TimeUnit.SECONDS.toNanos(60);
        while (!samples.isEmpty() && samples.peekFirst() < cutoff) samples.removeFirst();
        samples.addLast(now);
        slowCallbacks.put(key, samples.size());
        long lastWarning = slowWarningAt.getOrDefault(key, Long.MIN_VALUE);
        if (samples.size() >= 3 && (lastWarning == Long.MIN_VALUE
            || now - lastWarning >= TimeUnit.SECONDS.toNanos(60))) {
            LoadedModule module = loaded.get(moduleId);
            String version = module == null ? "unknown" : module.descriptor.version();
            plugin.getLogger().warning("Module " + moduleId + " v" + version + " callback "
                + callback + " exceeded the 2ms main-thread budget " + samples.size()
                + " times in 60s (latest " + TimeUnit.NANOSECONDS.toMicros(elapsedNanos) + "µs)");
            slowWarningAt.put(key, now);
        }
    }

    private void quarantine(String moduleId, String reason) {
        LoadedModule module = loaded.remove(moduleId);
        if (module == null) return;
        quarantined.put(moduleId, reason);
        failureWindows.remove(moduleId);
        try { module.module.onDisable(); }
        catch (Exception | LinkageError e) {
            plugin.getLogger().log(Level.WARNING, "Quarantined module disable failed: " + moduleId, e);
        }
        module.context.close();
        try { module.loader.close(); }
        catch (IOException e) {
            plugin.getLogger().log(Level.WARNING, "Quarantined module classloader close failed: " + moduleId, e);
        }
        plugin.getLogger().severe("Module " + moduleId + " quarantined — " + reason);
    }

    private void unload(String moduleId, String reason) {
        LoadedModule module = loaded.remove(moduleId);
        if (module == null) return;
        try { module.module.onDisable(); }
        catch (Exception | LinkageError error) { plugin.getLogger().log(Level.WARNING, "Module disable failed: " + moduleId, error); }
        module.context.close();
        try { module.loader.close(); } catch (IOException ignored) {}
        plugin.getLogger().info("Module " + moduleId + " unloaded — " + reason);
    }

    /** The kernel's provider ledger, offered to modules through their context (ADR-0147). */
    public void managedProviders(com.apeyron.theatron.api.provider.ManagedProviders view) {
        this.managedProviders = view;
    }

    com.apeyron.theatron.api.provider.ManagedProviders managedProviders() {
        var view = managedProviders;
        if (view == null) throw new UnsupportedOperationException("managedProviders");
        return view;
    }

    /** Keeps a bounded copy of one module's report for {@code moduleHealth.<moduleId>}; null withdraws it. */
    void publishHealth(String moduleId, JsonObject report) {
        if (report == null) {
            healthReports.remove(moduleId);
            return;
        }
        if (report.toString().length() > MAX_HEALTH_REPORT_CHARS) {
            plugin.getLogger().warning("Module " + moduleId + " health report exceeds "
                + MAX_HEALTH_REPORT_CHARS + " characters; it is not sent.");
            healthReports.remove(moduleId);
            return;
        }
        healthReports.put(moduleId, report.deepCopy());
    }

    /** The latest report of every loaded module that published one. */
    public Map<String, JsonObject> healthReports() {
        return Map.copyOf(healthReports);
    }

    Registration registerFrameHandler(String moduleId, String type, Consumer<JsonObject> handler) {
        OwnedFrameHandler owned = new OwnedFrameHandler(moduleId, handler);
        frameHandlers.computeIfAbsent(type, ignored -> new CopyOnWriteArrayList<>()).add(owned);
        return () -> frameHandlers.getOrDefault(type, List.of()).remove(owned);
    }

    Registration contributeCommand(String moduleId, LiteralArgumentBuilder<CommandSourceStack> node) {
        OwnedCommand command = new OwnedCommand(moduleId, node);
        commandContributions.add(command);
        return () -> commandContributions.remove(command);
    }

    public List<LiteralArgumentBuilder<CommandSourceStack>> commandContributions() {
        return commandContributions.stream().map(OwnedCommand::node).toList();
    }

    public Set<String> commandNames() {
        return commandContributions.stream().map(command -> command.node().getLiteral())
            .collect(java.util.stream.Collectors.toUnmodifiableSet());
    }

    public CompletableFuture<Suggestions> suggestCommand(
        CommandSourceStack source, SuggestionsBuilder builder
    ) {
        CommandDispatcher<CommandSourceStack> dispatcher = new CommandDispatcher<>();
        commandContributions.forEach(command -> {
            CommandNode<CommandSourceStack> node = command.node().build();
            if (node.canUse(source)) dispatcher.getRoot().addChild(permittedCommand(node, source));
        });
        // Parse the original input from the module argument so replacement ranges stay absolute.
        StringReader reader = new StringReader(builder.getInput());
        reader.setCursor(builder.getStart());
        return dispatcher.getCompletionSuggestions(dispatcher.parse(reader, source));
    }

    private static CommandNode<CommandSourceStack> permittedCommand(
        CommandNode<CommandSourceStack> node, CommandSourceStack source
    ) {
        // Brigadier completion does not apply child requirements itself.
        var permitted = node.createBuilder();
        node.getChildren().stream().filter(child -> child.canUse(source))
            .forEach(child -> permitted.then(permittedCommand(child, source)));
        return permitted.build();
    }

    public int executeCommand(String input, CommandSourceStack source) throws CommandSyntaxException {
        CommandDispatcher<CommandSourceStack> dispatcher = new CommandDispatcher<>();
        commandContributions.forEach(command -> dispatcher.getRoot().addChild(command.node().build()));
        String root = input.stripLeading().split("\\s+", 2)[0];
        String moduleId = commandContributions.stream()
            .filter(command -> command.node().getLiteral().equals(root))
            .map(OwnedCommand::moduleId)
            .findFirst()
            .orElse("unknown");
        long started = System.nanoTime();
        try {
            return dispatcher.execute(input, source);
        } catch (RuntimeException | LinkageError error) {
            recordFailure(moduleId, "command " + root, error);
            throw error;
        } finally {
            if (Bukkit.isPrimaryThread()) {
                recordTiming(moduleId, "command " + root, System.nanoTime() - started);
            }
        }
    }

    CapabilityRegistry capabilities() { return capabilities; }

    RuntimeMaterializerRegistry runtimeMaterializers(String moduleId) {
        return new RuntimeMaterializerRegistry() {
            @Override public Registration register(RuntimeMaterializer materializer) {
                RuntimeMaterializer owned = new RuntimeMaterializer() {
                    @Override public RuntimeMaterializerDescriptor descriptor() {
                        return materializer.descriptor();
                    }

                    @Override public java.util.Set<String> referenceKinds() { return materializer.referenceKinds(); }
                    @Override public java.util.Map<com.apeyron.theatron.api.runtime.RuntimeResourceReference, String> resolveReferences(
                        com.apeyron.theatron.api.runtime.RuntimeMaterializationContext candidate,
                        List<RuntimeResourceView> resources,
                        java.util.Set<com.apeyron.theatron.api.runtime.RuntimeResourceReference> requested
                    ) throws Exception {
                        return invokeModuleCallback(moduleId, "materializer references " + descriptor().id(),
                            () -> materializer.resolveReferences(candidate, resources, requested));
                    }

                    @Override
                    public PreparedRuntimeMaterialization prepare(
                        com.apeyron.theatron.api.runtime.RuntimeMaterializationContext materializationContext,
                        List<RuntimeResourceView> resources
                    ) throws Exception {
                        PreparedRuntimeMaterialization prepared = invokeModuleCallback(
                            moduleId, "materializer prepare " + descriptor().id(),
                            () -> materializer.prepare(materializationContext, resources));
                        return new PreparedRuntimeMaterialization() {
                            @Override public String id() { return prepared.id(); }
                            @Override public void apply() throws Exception {
                                invokeModuleCallback(moduleId,
                                    "materializer apply " + descriptor().id(), () -> {
                                        prepared.apply();
                                        return null;
                                    });
                            }
                            @Override public void publish() throws Exception {
                                invokeModuleCallback(moduleId,
                                    "materializer publish " + descriptor().id(), () -> {
                                        prepared.publish();
                                        return null;
                                    });
                            }
                            @Override public void awaitDurability() throws Exception {
                                invokeModuleCallback(moduleId,
                                    "materializer durability " + descriptor().id(), () -> {
                                        prepared.awaitDurability();
                                        return null;
                                    });
                            }
                            @Override public void finalizePublication() throws Exception {
                                invokeModuleCallback(moduleId,
                                    "materializer finalize " + descriptor().id(), () -> {
                                        prepared.finalizePublication();
                                        return null;
                                    });
                            }
                            @Override public void afterPublish() throws Exception {
                                invokeModuleCallback(moduleId,
                                    "materializer refresh " + descriptor().id(), () -> {
                                        prepared.afterPublish();
                                        return null;
                                    });
                            }
                            @Override public void discard() throws Exception {
                                invokeModuleCallback(moduleId,
                                    "materializer discard " + descriptor().id(), () -> {
                                        prepared.discard();
                                        return null;
                                    });
                            }
                            @Override public void compensate(
                                com.apeyron.theatron.api.runtime.RuntimeMaterializationContext previousContext,
                                List<RuntimeResourceView> previousResources
                            ) throws Exception {
                                invokeModuleCallback(moduleId,
                                    "materializer compensate " + descriptor().id(), () -> {
                                        prepared.compensate(previousContext, previousResources);
                                        return null;
                                    });
                            }
                            @Override public void awaitCompensationDurability() throws Exception {
                                invokeModuleCallback(moduleId,
                                    "materializer compensation durability " + descriptor().id(), () -> {
                                        prepared.awaitCompensationDurability();
                                        return null;
                                    });
                            }
                        };
                    }
                };
                return runtimeMaterializers.register(moduleId, owned);
            }
        };
    }

    public RuntimeMaterializerRegistryImpl runtimeMaterializers() {
        return runtimeMaterializers;
    }

    public <T> Registration provideCapability(Capability<T> capability, T implementation) {
        return capabilities().provide(capability, implementation);
    }

    public <T> Registration watchCapability(Capability<T> capability, java.util.function.Consumer<T> available, Runnable unavailable) {
        return capabilities().watch(capability, available, unavailable);
    }

    public <T> Optional<T> findCapability(Capability<T> capability) {
        return capabilities().find(capability);
    }

    ExecutorService asyncExecutor() { return async; }
    void send(String frame) { sender.accept(frame); }
    void sendMap(String coalesceKey, String frame) {
        mapBatchSender.send(coalesceKey, List.of(frame), MapBatchDelivery.noop());
    }
    boolean sendMapBatch(String replacementKey, List<String> frames, MapBatchDelivery delivery) {
        return mapBatchSender.send(replacementKey, List.copyOf(frames), delivery);
    }
    @Override public boolean isEnabled(String id) { return loaded.containsKey(id); }
    @Override public Optional<String> version(String id) { return Optional.ofNullable(loaded.get(id)).map(m -> m.descriptor.version()); }
    @Override public Set<String> enabledIds() { return Set.copyOf(loaded.keySet()); }
    @Override public Set<String> providedCapabilities() {
        return loaded.values().stream()
            .flatMap(module -> module.descriptor.provides().stream())
            .collect(java.util.stream.Collectors.toUnmodifiableSet());
    }
    public Set<String> hotUnloadableIds() {
        return loaded.entrySet().stream()
            .filter(entry -> entry.getValue().descriptor.hotUnload())
            .map(Map.Entry::getKey)
            .collect(java.util.stream.Collectors.toUnmodifiableSet());
    }
    public Map<String, String> failedReasons() { return Map.copyOf(failed); }
    /** The failed modules that are unavailable only because of a provider (see {@link #providerScopedFailures}). */
    public Set<String> providerScopedFailureIds() {
        return providerScopedFailures.stream().filter(failed::containsKey)
            .collect(java.util.stream.Collectors.toUnmodifiableSet());
    }
    public Map<String, String> quarantinedReasons() { return Map.copyOf(quarantined); }
    public Map<String, Integer> slowCallbacks() { return Map.copyOf(slowCallbacks); }
    public List<ProviderEvidence> providerEvidence() {
        return providerEvidence.values().stream()
            .sorted(java.util.Comparator.comparing(evidence -> evidence.requirement().capability()))
            .toList();
    }

    /** Re-runs live provider probes for the current plan; compatibility evidence is never permanent. */
    public List<ProviderEvidence> refreshProviderEvidence() {
        List<ProviderEvidence> previousEvidence = providerEvidence();
        providerEvidence.clear();
        var owners = new java.util.TreeMap<String, List<LoadedModule>>();
        for (LoadedModule module : loaded.values()) {
            for (var requirement : module.descriptor.providerRequirements()) {
                owners.computeIfAbsent(requirement.capability(), ignored -> new ArrayList<>()).add(module);
            }
        }
        List<org.bukkit.plugin.Plugin> observed =
            Arrays.asList(plugin.getServer().getPluginManager().getPlugins());
        for (var entry : owners.entrySet()) {
            List<LoadedModule> consumers = entry.getValue();
            var requirement = consumers.getFirst().descriptor.providerRequirements().stream()
                .filter(item -> item.capability().equals(entry.getKey())).findFirst().orElseThrow();
            List<String> moduleIds = consumers.stream()
                .map(item -> item.descriptor.id()).sorted().toList();
            List<org.bukkit.plugin.Plugin> candidates = providerCandidates(requirement, observed);
            List<org.bukkit.plugin.Plugin> enabled = candidates.stream()
                .filter(org.bukkit.plugin.Plugin::isEnabled).toList();
            if (enabled.size() != 1) {
                String reason = enabled.size() > 1
                    ? "Multiple enabled candidates satisfy this provider capability."
                    : candidates.isEmpty() ? "Provider is missing." : "The detected provider is disabled.";
                for (org.bukkit.plugin.Plugin candidate : candidates) {
                    ProviderRuntimeCandidate runtime = runtimeCandidate(
                        candidate, ProviderProbeResult.failed(reason));
                    providerEvidence.put(providerEvidenceKey(requirement.capability(), runtime.instanceId()),
                        new ProviderEvidence(moduleIds, requirement, runtime));
                }
                continue;
            }
            org.bukkit.plugin.Plugin selected = enabled.getFirst();
            ProviderProbeResult probe;
            try {
                probe = consumers.getFirst().module.probeProvider(requirement.capability(), selected);
            } catch (RuntimeException | LinkageError failure) {
                probe = ProviderProbeResult.failed(conciseReason(failure));
            }
            ProviderRuntimeCandidate runtime = runtimeCandidate(selected, probe);
            providerEvidence.put(providerEvidenceKey(requirement.capability(), runtime.instanceId()),
                new ProviderEvidence(moduleIds, requirement, runtime));
        }
        // A provider-blocked module has no live instance on which to rerun its adapter probe. Keep
        // that failure visible until loadAll retries the module (after a rescan or restart), while
        // still replacing evidence for every currently loaded consumer above.
        for (ProviderEvidence previous : previousEvidence) {
            List<String> blockedModules = previous.moduleIds().stream()
                .filter(moduleId -> !loaded.containsKey(moduleId))
                .toList();
            if (blockedModules.isEmpty()) continue;
            String key = providerEvidenceKey(
                previous.requirement().capability(), previous.candidate().instanceId());
            ProviderEvidence refreshed = providerEvidence.get(key);
            if (refreshed == null) {
                providerEvidence.put(key, new ProviderEvidence(
                    blockedModules, previous.requirement(), previous.candidate()));
                continue;
            }
            var affected = new java.util.TreeSet<String>(refreshed.moduleIds());
            affected.addAll(blockedModules);
            providerEvidence.put(key, new ProviderEvidence(
                List.copyOf(affected), refreshed.requirement(), refreshed.candidate()));
        }
        return providerEvidence();
    }

    private final class LoadBatch {
        private final Runnable completion;
        private final List<Runnable> after = new ArrayList<>();
        private Map<String, Candidate> candidates = Map.of();
        private Set<String> pending = Set.of();
        private final Object discoverySubmissionLock = new Object();
        private final Object discoveryWorkerLifecycle = new Object();
        private Future<?> discoveryFuture;
        private PendingModuleLoad current;
        private volatile boolean finished;
        private final AtomicReference<DiscoveryState> discoveryState =
            new AtomicReference<>(DiscoveryState.QUEUED);

        private LoadBatch(Runnable completion) {
            this.completion = completion;
        }

        private void prepare(Map<String, String> suppliedConflicts) {
            RejectedExecutionException submissionFailure = null;
            synchronized (discoverySubmissionLock) {
                if (closed || finished) return;
                try {
                    discoveryFuture = async.submit(() -> {
                        try {
                            if (!admitDiscoveryWorker()) return;
                            discoveryAdmissionObserver.run();
                            if (!beginDiscoveryFilesystem()) return;
                            discoveryFilesystemAdmissionObserver.run();
                            PreparedDiscovery discovery = discoverCandidates(suppliedConflicts);
                            if (closed || finished) return;
                            try {
                                mainThreadScheduler.execute(
                                    () -> activateDiscovery(discovery, this));
                            } catch (RuntimeException schedulingFailure) {
                                rejectDiscovery(schedulingFailure);
                            }
                        } finally {
                            exitDiscoveryWorker();
                        }
                    });
                } catch (RejectedExecutionException failure) {
                    submissionFailure = failure;
                }
            }
            if (submissionFailure != null) rejectDiscovery(submissionFailure);
        }

        private boolean admitDiscoveryWorker() {
            return discoveryState.compareAndSet(
                DiscoveryState.QUEUED, DiscoveryState.ADMITTED);
        }

        private void exitDiscoveryWorker() {
            discoveryState.set(DiscoveryState.EXITED);
            synchronized (discoveryWorkerLifecycle) {
                discoveryWorkerLifecycle.notifyAll();
            }
        }

        private boolean beginDiscoveryFilesystem() {
            return discoveryState.compareAndSet(
                DiscoveryState.ADMITTED, DiscoveryState.IO_STARTED);
        }

        private boolean cancelDiscovery() {
            while (true) {
                DiscoveryState state = discoveryState.get();
                if (state == DiscoveryState.IO_STARTED) return true;
                if (state == DiscoveryState.CANCELLED || state == DiscoveryState.EXITED) {
                    return false;
                }
                if (discoveryState.compareAndSet(state, DiscoveryState.CANCELLED)) return false;
            }
        }

        private void awaitDiscoveryWorkerExit(boolean filesystemStarted) {
            if (!filesystemStarted) return;
            boolean interrupted = false;
            long deadline = System.nanoTime()
                + TimeUnit.MILLISECONDS.toNanos(DISCOVERY_SHUTDOWN_MILLIS);
            synchronized (discoveryWorkerLifecycle) {
                while (discoveryState.get() == DiscoveryState.IO_STARTED) {
                    long remaining = deadline - System.nanoTime();
                    if (remaining <= 0) break;
                    try {
                        TimeUnit.NANOSECONDS.timedWait(
                            discoveryWorkerLifecycle, remaining);
                    } catch (InterruptedException ignored) {
                        interrupted = true;
                    }
                }
            }
            if (interrupted) Thread.currentThread().interrupt();
        }

        private void activate(Map<String, Candidate> candidates, Set<String> pending) {
            if (finished || closed) return;
            this.candidates = candidates;
            this.pending = pending;
            advance();
        }

        private void rejectDiscovery(Throwable failure) {
            boolean published = false;
            synchronized (loadLifecycleLock) {
                if (!finished && activeLoad == this && !closed) {
                    finished = true;
                    activeLoad = null;
                    List<Runnable> queued = List.copyOf(after);
                    after.clear();
                    RejectedDiscovery rejected =
                        new RejectedDiscovery(completion, queued, failure);
                    mainThreadRecoveries.add(() -> recoverRejectedDiscovery(rejected));
                    published = true;
                }
            }
            if (published) scheduleMainThreadRecoveryDrain();
        }

        private void advance() {
            if (finished || closed) return;
            String next = pending.stream()
                .filter(id -> loaded.keySet().containsAll(
                    candidates.get(id).descriptor.requiredModules()))
                .findFirst().orElse(null);
            if (next == null) {
                markProviderScopedDependants();
                for (String id : pending) {
                    String reason = "missing or cyclic module dependencies: "
                        + candidates.get(id).descriptor.requiredModules();
                    failed.put(id, reason);
                    if (reason.equals(previousFailures.get(id))) {
                        plugin.getLogger().fine("Module " + id + " still has " + reason);
                    } else {
                        plugin.getLogger().severe("Module " + id + " has " + reason);
                    }
                }
                pending.clear();
                finish();
                return;
            }

            Candidate candidate = candidates.get(next);
            pending.remove(next);
            if (retiredPreparations.containsKey(next)) {
                failed.put(next,
                    "previous timed-out provider preparation is still stopping");
                advance();
                return;
            }
            var physicalConflict = candidate.descriptor.providerRequirements().stream()
                .filter(requirement -> physicalProviderConflicts.containsKey(requirement.capability()))
                .findFirst();
            if (physicalConflict.isPresent()) {
                var requirement = physicalConflict.get();
                String reason = physicalProviderConflicts.get(requirement.capability());
                List<org.bukkit.plugin.Plugin> observed = providerCandidates(requirement,
                    Arrays.asList(plugin.getServer().getPluginManager().getPlugins()));
                replaceProviderEvidence(candidate.descriptor.id(), requirement,
                    observed.stream().map(provider -> runtimeCandidate(
                        provider, ProviderProbeResult.failed(reason))).toList());
                failed.put(next, reason);
                providerScopedFailures.add(next);
                advance();
                return;
            }
            String missingPlugin = missingPlugin(candidate.descriptor);
            if (missingPlugin != null) {
                failed.put(next, "required plugin is unavailable: " + missingPlugin);
                providerScopedFailures.add(next);
                advance();
                return;
            }
            beginLoad(candidate, failure -> {
                current = null;
                if (failure != null) {
                    String reason = conciseReason(failure);
                    failed.put(next, reason);
                    if (providerCaused(failure)) providerScopedFailures.add(next);
                    if (reason.equals(previousFailures.get(next))) {
                        plugin.getLogger().fine("Module " + next + " still fails to load: " + reason);
                    } else {
                        plugin.getLogger().log(Level.SEVERE,
                            "Module " + next + " failed to load", failure);
                    }
                }
                advance();
            });
        }

        /** A pending module whose every unloaded requirement failed for a provider reason fails for it too. */
        private void markProviderScopedDependants() {
            boolean grew = true;
            while (grew) {
                grew = false;
                for (String id : pending) {
                    if (providerScopedFailures.contains(id)) continue;
                    List<String> unloaded = candidates.get(id).descriptor.requiredModules().stream()
                        .filter(required -> !loaded.containsKey(required))
                        .toList();
                    if (!unloaded.isEmpty() && providerScopedFailures.containsAll(unloaded)) {
                        providerScopedFailures.add(id);
                        grew = true;
                    }
                }
            }
        }

        private void finish() {
            List<Runnable> queued;
            synchronized (loadLifecycleLock) {
                if (finished || closed || activeLoad != this) return;
                finished = true;
                activeLoad = null;
                queued = List.copyOf(after);
                after.clear();
            }
            logStartupSummary();
            runLoadCallbacks(completion, queued);
        }

        private void cancel(boolean filesystemStarted) {
            synchronized (discoverySubmissionLock) {
                finished = true;
                if (discoveryFuture != null) discoveryFuture.cancel(true);
            }
            awaitDiscoveryWorkerExit(filesystemStarted);
            if (current != null) current.cancel();
            after.clear();
        }
    }

    private final class PendingModuleLoad {
        private static final long PROBE_TIMEOUT_TICKS = 100L;
        private final Candidate candidate;
        private final TheatronModule module;
        private final ModuleContextImpl context;
        private final URLClassLoader loader;
        private final List<org.bukkit.plugin.Plugin> selectedProviders;
        private final Consumer<Throwable> completion;
        private int probeIndex;
        private AsyncProbe activeProbe;
        private volatile boolean finished;
        private final java.util.concurrent.atomic.AtomicBoolean cleaned =
            new java.util.concurrent.atomic.AtomicBoolean();

        private PendingModuleLoad(
            Candidate candidate,
            TheatronModule module,
            ModuleContextImpl context,
            URLClassLoader loader,
            List<org.bukkit.plugin.Plugin> selectedProviders,
            Consumer<Throwable> completion
        ) {
            this.candidate = candidate;
            this.module = module;
            this.context = context;
            this.loader = loader;
            this.selectedProviders = selectedProviders;
            this.completion = completion;
            synchronized (loadLifecycleLock) {
                if (activeLoad != null) activeLoad.current = this;
            }
        }

        private void advance() {
            if (finished || closed) return;
            try {
                while (probeIndex < candidate.descriptor.providerRequirements().size()) {
                    var requirement = candidate.descriptor.providerRequirements().get(probeIndex);
                    org.bukkit.plugin.Plugin selected = selectedProviders.get(probeIndex);
                    String evidenceKey = providerEvidenceKey(
                        requirement.capability(), providerInstanceId(selected));
                    ProviderEvidence existing = providerEvidence.get(evidenceKey);
                    if (existing != null) {
                        if (!existing.requirement().equals(requirement)) {
                            throw new ProviderCompatibilityException(requirement.capability(),
                                "runtime modules selected conflicting provider implementations");
                        }
                        ProviderEvidence shared = existing.withModule(candidate.descriptor.id());
                        providerEvidence.put(evidenceKey, shared);
                        requireUsable(requirement.capability(), shared.candidate().probe());
                        probeIndex++;
                        continue;
                    }

                    ProviderProbePlan plan;
                    try {
                        plan = Objects.requireNonNull(
                            module.planProviderProbe(requirement.capability(), selected),
                            "provider probe plan");
                    } catch (RuntimeException | LinkageError failure) {
                        observeFailedProbe(requirement, selected, failure);
                        throw new ProviderCompatibilityException(
                            requirement.capability(), conciseReason(failure));
                    }
                    if (plan.requiresAsyncPreparation()) {
                        beginAsyncProbe(requirement, selected, plan);
                        return;
                    }
                    ProviderProbeResult result;
                    try {
                        result = Objects.requireNonNull(plan.prepare().verify(), "provider probe result");
                    } catch (Exception | LinkageError failure) {
                        observeFailedProbe(requirement, selected, failure);
                        throw new ProviderCompatibilityException(
                            requirement.capability(), conciseReason(failure));
                    }
                    observeProbe(requirement, selected, result);
                    requireUsable(requirement.capability(), result);
                    probeIndex++;
                }
                module.onEnable();
                loaded.put(candidate.descriptor.id(),
                    new LoadedModule(candidate.descriptor, module, context, loader));
                finish(null, false);
            } catch (Exception | LinkageError failure) {
                finish(failure, true);
            }
        }

        private void beginAsyncProbe(
            com.apeyron.theatron.api.provider.ProviderRequirement requirement,
            org.bukkit.plugin.Plugin selected,
            ProviderProbePlan plan
        ) {
            AsyncProbe pending = new AsyncProbe(requirement, selected);
            activeProbe = pending;
            pending.timeout = plugin.getServer().getScheduler().runTaskLater(plugin, () -> {
                if (!pending.chooseOutcome()) return;
                java.util.concurrent.TimeoutException timeout =
                    new java.util.concurrent.TimeoutException("provider probe preparation timed out");
                observeFailedProbe(requirement, selected, timeout);
                pending.timeoutFailure = new ProviderCompatibilityException(
                    requirement.capability(), conciseReason(timeout));
                pending.requestStop(false);
                retiredPreparations.put(candidate.descriptor.id(), this);
                if (pending.workerExited.get()) cleanupTimedOutProbe(pending);
                finish(pending.timeoutFailure, false);
            }, PROBE_TIMEOUT_TICKS);
            async.execute(() -> {
                if (!pending.enterWorker()) return;
                ProviderProbePlan.PreparedProbe prepared = null;
                Throwable failure = null;
                try {
                    prepared = Objects.requireNonNull(plan.prepare(), "prepared provider probe");
                } catch (Exception | LinkageError error) {
                    failure = error;
                }
                ProviderProbePlan.PreparedProbe result = prepared;
                Throwable error = failure;
                pending.prepared = result;
                pending.preparationFailure = error;
                if (pending.exitWorker() || closed) {
                    releaseAfterWorkerShutdown();
                    return;
                }
                try {
                    mainThreadScheduler.execute(() -> completeAsyncProbe(pending));
                } catch (RuntimeException schedulingFailure) {
                    if (closed) releaseAfterWorkerShutdown();
                    else enqueueMainThreadRecovery(() -> completeAsyncProbe(pending));
                }
            });
        }

        private void completeAsyncProbe(AsyncProbe pending) {
            if (pending.timeoutFailure != null) {
                cleanupTimedOutProbe(pending);
                return;
            }
            if (!pending.chooseOutcome() || finished || closed) return;
            if (pending.timeout != null) pending.timeout.cancel();
            activeProbe = null;
            try {
                if (pending.preparationFailure != null) {
                    observeFailedProbe(
                        pending.requirement, pending.selected, pending.preparationFailure);
                    throw new ProviderCompatibilityException(
                        pending.requirement.capability(), conciseReason(pending.preparationFailure));
                }
                ProviderProbeResult result;
                try {
                    result = Objects.requireNonNull(
                        pending.prepared.verify(), "provider probe result");
                } catch (Exception | LinkageError failure) {
                    observeFailedProbe(pending.requirement, pending.selected, failure);
                    throw new ProviderCompatibilityException(
                        pending.requirement.capability(), conciseReason(failure));
                }
                observeProbe(pending.requirement, pending.selected, result);
                requireUsable(pending.requirement.capability(), result);
                probeIndex++;
                advance();
            } catch (Exception | LinkageError failure) {
                finish(failure, true);
            }
        }

        private void cleanupTimedOutProbe(AsyncProbe pending) {
            if (!pending.workerExited.get()) return;
            if (closed) {
                releaseAfterWorkerShutdown();
                return;
            }
            cleanup();
        }

        private void observeProbe(
            com.apeyron.theatron.api.provider.ProviderRequirement requirement,
            org.bukkit.plugin.Plugin selected,
            ProviderProbeResult result
        ) {
            String evidenceKey = providerEvidenceKey(
                requirement.capability(), providerInstanceId(selected));
            providerEvidence.put(evidenceKey, new ProviderEvidence(
                List.of(candidate.descriptor.id()), requirement, runtimeCandidate(selected, result)));
        }

        private void observeFailedProbe(
            com.apeyron.theatron.api.provider.ProviderRequirement requirement,
            org.bukkit.plugin.Plugin selected,
            Throwable failure
        ) {
            observeProbe(requirement, selected, ProviderProbeResult.failed(conciseReason(failure)));
        }

        private void requireUsable(String capability, ProviderProbeResult result)
            throws ProviderCompatibilityException {
            if (!result.usable()) {
                throw new ProviderCompatibilityException(capability, result.reason());
            }
        }

        private void finish(Throwable failure, boolean cleanup) {
            if (finished) return;
            finished = true;
            if (activeProbe != null) activeProbe.cancel();
            if (cleanup) cleanup();
            completion.accept(failure);
        }

        private void cleanup() {
            if (!cleaned.compareAndSet(false, true)) return;
            try {
                try { module.onDisable(); }
                catch (Exception | LinkageError cleanupError) {
                    plugin.getLogger().log(Level.WARNING,
                        "Partially loaded module disable failed: "
                            + candidate.descriptor.id(), cleanupError);
                }
                context.close();
                try { loader.close(); } catch (IOException ignored) {}
            } finally {
                retiredPreparations.remove(candidate.descriptor.id(), this);
            }
        }

        private void cancel() {
            if (finished) return;
            finished = true;
            if (activeProbe != null) {
                activeProbe.cancelForShutdown();
                if (activeProbe.workerExited.get()) releaseAfterWorkerShutdown();
                return;
            }
            cleanup();
        }

        private void releaseAfterWorkerShutdown() {
            if (!cleaned.compareAndSet(false, true)) return;
            // Paper owns the kernel plugin's Bukkit registration/task cleanup on disable. Once the
            // kernel is closed there is no supported way to schedule this partial module's own
            // onDisable/context revocation back onto the main thread. Never run those callbacks
            // from the preparation worker; release only the classloader after preparation stops.
            try { loader.close(); }
            catch (IOException ignored) {}
            finally { retiredPreparations.remove(candidate.descriptor.id(), this); }
        }

        private void cancelRetired() {
            AsyncProbe pending = activeProbe;
            if (pending == null) return;
            pending.cancelForShutdown();
            if (pending.workerExited.get()) releaseAfterWorkerShutdown();
        }

        private final class AsyncProbe {
            private final com.apeyron.theatron.api.provider.ProviderRequirement requirement;
            private final org.bukkit.plugin.Plugin selected;
            private final java.util.concurrent.atomic.AtomicBoolean outcomeChosen =
                new java.util.concurrent.atomic.AtomicBoolean();
            private final java.util.concurrent.atomic.AtomicBoolean workerExited =
                new java.util.concurrent.atomic.AtomicBoolean();
            private final java.util.concurrent.atomic.AtomicBoolean shutdownRequested =
                new java.util.concurrent.atomic.AtomicBoolean();
            private final Object workerLifecycle = new Object();
            private boolean stopRequested;
            private Thread workerThread;
            private BukkitTask timeout;
            private volatile ProviderProbePlan.PreparedProbe prepared;
            private volatile Throwable preparationFailure;
            private volatile Throwable timeoutFailure;

            private AsyncProbe(
                com.apeyron.theatron.api.provider.ProviderRequirement requirement,
                org.bukkit.plugin.Plugin selected
            ) {
                this.requirement = requirement;
                this.selected = selected;
            }

            private boolean chooseOutcome() {
                return outcomeChosen.compareAndSet(false, true);
            }

            private void cancel() {
                outcomeChosen.set(true);
                if (timeout != null) timeout.cancel();
            }

            private void cancelForShutdown() {
                shutdownRequested.set(true);
                cancel();
                requestStop(true);
            }

            /** Claims preparation only while lifecycle cleanup cannot run concurrently. */
            private boolean enterWorker() {
                synchronized (workerLifecycle) {
                    if (stopRequested) return false;
                    workerThread = Thread.currentThread();
                    return true;
                }
            }

            /** Marks all preparation resource access complete and returns shutdown ownership. */
            private boolean exitWorker() {
                synchronized (workerLifecycle) {
                    workerThread = null;
                    workerExited.set(true);
                    return shutdownRequested.get();
                }
            }

            /**
             * Prevents a queued worker from starting, or interrupts an admitted worker without
             * claiming that its resource access has ended.
             */
            private void requestStop(boolean shutdown) {
                if (shutdown) shutdownRequested.set(true);
                Thread running;
                synchronized (workerLifecycle) {
                    stopRequested = true;
                    running = workerThread;
                    if (running == null) workerExited.set(true);
                }
                if (running != null) running.interrupt();
            }
        }
    }

    @Override
    public void close() {
        LoadBatch batch;
        boolean discoveryFilesystemStarted;
        synchronized (loadLifecycleLock) {
            if (closed) return;
            closed = true;
            batch = activeLoad;
            activeLoad = null;
            mainThreadRecoveries.clear();
            discoveryFilesystemStarted = batch != null && batch.cancelDiscovery();
        }
        if (batch != null) batch.cancel(discoveryFilesystemStarted);
        List.copyOf(retiredPreparations.values())
            .forEach(PendingModuleLoad::cancelRetired);
        capabilities.beginShutdown();
        List<LoadedModule> modules = new ArrayList<>(loaded.values());
        Collections.reverse(modules);
        for (LoadedModule loadedModule : modules) {
            try { loadedModule.module.onDisable(); }
            catch (Exception | LinkageError e) { plugin.getLogger().log(Level.WARNING, "Module disable failed: " + loadedModule.descriptor.id(), e); }
            loadedModule.context.close();
            try { loadedModule.loader.close(); } catch (IOException ignored) {}
        }
        loaded.clear();
        failed.clear();
        quarantined.clear();
        quarantinePending.clear();
        failureWindows.clear();
        slowWindows.clear();
        slowWarningAt.clear();
        slowCallbacks.clear();
        frameHandlers.clear();
        capabilities.clear();
        runtimeMaterializers.clear();
        commandContributions.clear();
        providerEvidence.clear();
        async.shutdownNow();
        durableIo.shutdown();
        try {
            if (!durableIo.awaitTermination(DURABLE_SHUTDOWN_SECONDS, java.util.concurrent.TimeUnit.SECONDS)) {
                plugin.getLogger().severe("Durable module I/O did not drain before shutdown deadline");
                durableIo.shutdownNow();
            }
        } catch (InterruptedException interrupted) {
            durableIo.shutdownNow();
            Thread.currentThread().interrupt();
        }
    }

    private record Candidate(Path path, ModuleDescriptor descriptor) {}
    private enum DiscoveryState { QUEUED, ADMITTED, IO_STARTED, CANCELLED, EXITED }
    private record PreparedDiscovery(
        Map<String, Candidate> candidates,
        Map<String, String> physicalConflicts,
        List<DiscoveryFailure> failures,
        boolean complete
    ) {}
    private record DiscoveryFailure(String name, Throwable cause) {}
    private record RejectedDiscovery(
        Runnable completion,
        List<Runnable> queued,
        Throwable failure
    ) {}
    private record OwnedFrameHandler(String moduleId, Consumer<JsonObject> handler) {}
    private record OwnedCommand(String moduleId, LiteralArgumentBuilder<CommandSourceStack> node) {}
    private record LoadedModule(ModuleDescriptor descriptor, TheatronModule module, ModuleContextImpl context, URLClassLoader loader) {}
    public record ProviderEvidence(
        List<String> moduleIds,
        com.apeyron.theatron.api.provider.ProviderRequirement requirement,
        ProviderRuntimeCandidate candidate
    ) {
        public ProviderEvidence {
            moduleIds = moduleIds.stream().distinct().sorted().toList();
            if (moduleIds.isEmpty()) throw new IllegalArgumentException("provider evidence needs a module owner");
        }

        public String moduleId() { return moduleIds.getFirst(); }

        ProviderEvidence withModule(String moduleId) {
            List<String> combined = new ArrayList<>(moduleIds);
            combined.add(moduleId);
            return new ProviderEvidence(combined, requirement, candidate);
        }
    }
    private static final class ProviderCompatibilityException extends Exception {
        ProviderCompatibilityException(String capability, String reason) {
            super("provider " + capability + " is incompatible: " + reason);
        }
    }
}
