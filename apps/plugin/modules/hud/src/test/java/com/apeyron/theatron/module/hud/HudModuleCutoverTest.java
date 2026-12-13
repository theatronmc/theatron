package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.*;
import com.apeyron.theatron.api.hud.HudProvider;
import com.apeyron.theatron.api.quest.QuestRuntime;
import com.apeyron.theatron.api.runtime.*;
import com.apeyron.theatron.plugin.runtime.*;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import java.util.logging.Logger;
import org.bukkit.Bukkit;
import org.bukkit.configuration.ConfigurationSection;
import org.bukkit.configuration.file.YamlConfiguration;
import org.bukkit.event.Listener;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;

import static org.junit.jupiter.api.Assertions.*;

final class HudModuleCutoverTest {
    @BeforeAll static void startServer() { MockBukkit.mock(); }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    @Test
    void cutsOverRollsBackAndRestoresPreferencesFromTheProtectedStoreOffline(@TempDir Path root)
        throws Exception {
        Path moduleRoot = root.resolve("hud");
        FakeContext firstContext = new FakeContext(moduleRoot);
        HudModule first = enable(firstContext);
        assertNotNull(firstContext.materializer);
        assertNotNull(firstContext.hud);
        assertFalse(firstContext.frames.containsKey("hud.reload"));
        assertNull(firstContext.command.build().getChild("reload"));
        assertNull(firstContext.command.build().getChild("dialogue"));
        assertFalse(java.nio.file.Files.exists(moduleRoot.resolve("huds")));

        UUID playerId = UUID.randomUUID();
        firstContext.hud.setEnabled(playerId, false);
        assertFalse(firstContext.hud.enabled(playerId));

        SnapshotFixture stable = snapshot("acq_hud_stable", List.of(hudFixture()));
        Path runtimeDatabase = root.resolve("protected-runtime.db");
        RuntimeSnapshot previous;
        RuntimeSnapshot parsedStable = new RuntimeSnapshotReader(exactTarget()).read(stable.envelope());
        firstContext.materializer.prepare(parsedStable.materializationContext(), views(parsedStable));
        try (RuntimeStore store = RuntimeStore.open(runtimeDatabase)) {
            store.stageDeployment(stable.deployment(RuntimeDeploymentStatus.STAGED), List.of(),
                Optional.of(RuntimePresentation.from(
                    stable.envelope().verified().materializationContext().orElseThrow())));
            RuntimeMaterializerRegistryImpl registry = registry(firstContext.materializer, false);
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store, new RuntimeSnapshotReader(exactTarget()), registry);
            ActivationResult activated = offThread(firstContext, () -> coordinator.activate(
                stable.acquiredDeploymentId(), stable.envelope()));
            assertTrue(activated.ok(), activated.message());
            assertEquals(1, firstContext.hud.status().huds());
            previous = new RuntimeSnapshotReader(exactTarget()).read(stable.envelope());

            SnapshotFixture empty = snapshot("acq_hud_empty", List.of());
            store.stageDeployment(empty.deployment(RuntimeDeploymentStatus.STAGED), List.of(),
                Optional.of(RuntimePresentation.from(
                    empty.envelope().verified().materializationContext().orElseThrow())));
            RuntimeMaterializerRegistryImpl failingRegistry = registry(firstContext.materializer, true);
            RuntimeActivationCoordinator failing = new RuntimeActivationCoordinator(
                store, new RuntimeSnapshotReader(exactTarget()), failingRegistry);
            ActivationResult rejected = offThread(firstContext, () -> failing.activate(
                empty.acquiredDeploymentId(), empty.envelope(), previous));
            assertFalse(rejected.ok());
            assertEquals(1, firstContext.hud.status().huds(), "later failure restored the signed HUD plan");
            assertEquals(Optional.of(stable.acquiredDeploymentId()), store.activeDeploymentId());
        }
        first.onDisable();

        FakeContext restartContext = new FakeContext(moduleRoot);
        HudModule restarted = enable(restartContext);
        assertFalse(restartContext.hud.enabled(playerId), "local preference survives definition replacement");
        try (RuntimeStore store = RuntimeStore.open(runtimeDatabase)) {
            RuntimeMaterializerRegistryImpl registry = registry(restartContext.materializer, false);
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store, new RuntimeSnapshotReader(exactTarget()), registry);
            ActivationResult restored = offThread(
                restartContext, () -> coordinator.restoreActive(stable.envelope()));
            assertTrue(restored.ok(), restored.message());
        }
        assertEquals(1, restartContext.hud.status().huds());
        assertEquals(0, restartContext.sendAttempts, "restart reconstruction did not contact the Engine");
        restarted.onDisable();
    }

    @Test
    void waitsForPersistedPreferencesBeforeStartingTheLiveRenderer(@TempDir Path root) throws Exception {
        Path moduleRoot = root.resolve("hud");
        assertTrue(moduleRoot.toFile().mkdirs());
        UUID playerId = UUID.randomUUID();
        YamlConfiguration preferences = new YamlConfiguration();
        preferences.set(playerId.toString(), false);
        preferences.save(moduleRoot.resolve("players.yml").toFile());
        QueuedExecutor initialization = new QueuedExecutor();
        FakeContext context = new FakeContext(moduleRoot, initialization);

        HudModule module = enable(context);
        assertEquals(0, context.repeatingRegistrations.get(), "no renderer starts before preferences finish loading");

        initialization.runAll();
        assertFalse(context.hud.enabled(playerId));
        assertEquals(1, context.repeatingRegistrations.get(), "live renderer starts after preferences load");
        module.onDisable();
    }

    @Test
    void bindsOneQuestPresentationSubscriptionAndClosesItOnCapabilityReplacementAndRemoval(@TempDir Path root) {
        FakeContext context = new FakeContext(root.resolve("hud"));
        RuntimeSource first = new RuntimeSource();
        RuntimeSource replacement = new RuntimeSource();
        context.questRuntime = first;

        HudModule module = enable(context);

        assertEquals(1, first.activeSubscriptions);
        assertEquals(1, context.questPresentationListeners,
            "an available Quest runtime registers one join/quit listener");
        context.replaceQuestRuntime(replacement);
        assertEquals(0, first.activeSubscriptions, "replacement closes the old Quest subscription");
        assertEquals(1, replacement.activeSubscriptions);
        assertEquals(1, context.questPresentationListeners,
            "replacement unregisters the retiring listener before registering the new one");

        context.replaceQuestRuntime(null);
        assertEquals(0, replacement.activeSubscriptions, "capability disappearance closes its Quest subscription");
        assertEquals(0, context.questPresentationListeners,
            "capability disappearance unregisters the retiring join/quit listener");
        module.onDisable();
        assertEquals(0, context.questPresentationListeners,
            "HUD shutdown leaves no Quest presentation listener behind");
    }

    private static RuntimeMaterializerRegistryImpl registry(RuntimeMaterializer hud, boolean failAfterHud) {
        RuntimeMaterializerRegistryImpl registry = new RuntimeMaterializerRegistryImpl();
        registry.register("hud", hud);
        if (failAfterHud) registry.register("zzz", failingMaterializer());
        return registry;
    }

    private static RuntimeMaterializer failingMaterializer() {
        return new RuntimeMaterializer() {
            @Override public RuntimeMaterializerDescriptor descriptor() {
                return new RuntimeMaterializerDescriptor("failure",
                    new RuntimeResourceKind("theatron:test.failure", 1), List.of());
            }
            @Override public PreparedRuntimeMaterialization prepare(
                RuntimeMaterializationContext context, List<RuntimeResourceView> resources
            ) {
                return new PreparedRuntimeMaterialization() {
                    @Override public String id() { return "failure"; }
                    @Override public void apply() { throw new IllegalStateException("injected later failure"); }
                    @Override public void publish() {}
                    @Override public void compensate(
                        RuntimeMaterializationContext previousContext, List<RuntimeResourceView> previousResources
                    ) {}
                };
            }
        };
    }

    private static List<RuntimeResourceView> views(RuntimeSnapshot snapshot) {
        return snapshot.resources().stream().map(resource -> new RuntimeResourceView(
            resource.key(), resource.kind(), resource.schemaVersion(), resource.body(),
            resource.requiredCapabilities(), resource.assetHashes())).toList();
    }

    private static HudModule enable(FakeContext context) {
        HudModule module = new HudModule();
        module.onLoad(context);
        module.onEnable();
        return module;
    }

    private static SnapshotFixture snapshot(String acquiredId, List<JsonObject> definitions) throws Exception {
        JsonArray resources = new JsonArray();
        for (JsonObject definition : definitions) {
            JsonObject resource = new JsonObject();
            resource.add("assetHashes", definition.getAsJsonArray("assetHashes").deepCopy());
            resource.add("body", definition.getAsJsonObject("body").deepCopy());
            resource.addProperty("key", definition.get("key").getAsString());
            resource.addProperty("kind", definition.get("kind").getAsString());
            resource.add("requiredCapabilities", definition.getAsJsonArray("requiredCapabilities").deepCopy());
            resource.addProperty("schemaVersion", definition.get("schemaVersion").getAsInt());
            resources.add(resource);
        }
        JsonObject canonicalRoot = new JsonObject();
        canonicalRoot.add("assets", new JsonArray());
        canonicalRoot.addProperty("formatVersion", 1);
        JsonArray requiredCapabilities = new JsonArray();
        if (!definitions.isEmpty()) requiredCapabilities.add("hud");
        canonicalRoot.add("requiredCapabilities", requiredCapabilities);
        canonicalRoot.add("resources", resources);
        String canonical = CanonicalJson.serialize(canonicalRoot);
        String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
            .digest(canonical.getBytes(StandardCharsets.UTF_8)));
        RuntimeMaterializationContext source = HudPlanParserTest.context();
        RuntimeMaterializationContext context = RuntimeMaterializationContext.verified(
            acquiredId, hash, exactTarget(), source.presentationInputHash(), source.resourcePack().orElseThrow());
        VerifiedDeploymentEnvelope verified = new VerifiedDeploymentEnvelope(
            "runtime-snapshot", "tenant", "server", "installation", acquiredId, hash,
            canonical.getBytes(StandardCharsets.UTF_8).length, new byte[]{1}, List.of(), Optional.of(context));
        return new SnapshotFixture(canonical, hash,
            new OpenedDeploymentEnvelope(verified, canonical.getBytes(StandardCharsets.UTF_8)));
    }

    private static JsonObject hudFixture() throws Exception {
        try (var input = HudModuleCutoverTest.class.getResourceAsStream("/v1/hud-definition.valid.json")) {
            return com.google.gson.JsonParser.parseString(new String(
                Objects.requireNonNull(input).readAllBytes(), StandardCharsets.UTF_8)).getAsJsonObject();
        }
    }

    private static String exactTarget() {
        return System.getProperty("theatron.target", "paper-1.21.4");
    }

    private static <T> T offThread(FakeContext context, java.util.concurrent.Callable<T> task)
        throws Exception {
        java.util.concurrent.CompletableFuture<T> result = java.util.concurrent.CompletableFuture.supplyAsync(() -> {
            try { return task.call(); }
            catch (Exception failure) { throw new java.util.concurrent.CompletionException(failure); }
        });
        while (!result.isDone()) {
            Runnable mainThreadTask = context.mainThreadTasks.poll(1, TimeUnit.SECONDS);
            if (mainThreadTask != null) mainThreadTask.run();
        }
        return result.join();
    }

    private record SnapshotFixture(String canonical, String hash, OpenedDeploymentEnvelope envelope) {
        String acquiredDeploymentId() { return envelope.verified().acquiredDeploymentId(); }
        RuntimeDeployment deployment(RuntimeDeploymentStatus status) {
            return new RuntimeDeployment("deployment-" + acquiredDeploymentId(),
                "delivery-" + acquiredDeploymentId(), acquiredDeploymentId(), hash, status,
                canonical.getBytes(StandardCharsets.UTF_8));
        }
    }

    private static final class FakeContext implements ModuleContext {
        private final File dataFolder;
        private final Map<String, Consumer<JsonObject>> frames = new HashMap<>();
        private final BlockingQueue<Runnable> mainThreadTasks = new LinkedBlockingQueue<>();
        private final AsyncExecutor async;
        private final AtomicInteger repeatingRegistrations = new AtomicInteger();
        private RuntimeMaterializer materializer;
        private HudProvider hud;
        private LiteralArgumentBuilder<CommandSourceStack> command;
        private QuestRuntime questRuntime;
        private Consumer<QuestRuntime> questAvailable = ignored -> {};
        private Runnable questUnavailable = () -> {};
        private int questPresentationListeners;
        private int sendAttempts;

        private FakeContext(Path root) {
            this(root, Runnable::run);
        }

        private FakeContext(Path root, AsyncExecutor async) {
            dataFolder = root.toFile();
            this.async = async;
            assertTrue(dataFolder.isDirectory() || dataFolder.mkdirs());
        }

        @Override public String moduleId() { return "hud"; }
        @Override public Logger logger() { return Logger.getLogger("hud-module-cutover-test"); }
        @Override public File dataFolder() { return dataFolder; }
        @Override public ConfigurationSection config() { return new YamlConfiguration(); }
        @Override public MainThread mainThread() {
            return new MainThread() {
                @Override public void execute(Runnable task) {
                    if (Bukkit.isPrimaryThread()) task.run(); else mainThreadTasks.add(task);
                }
                @Override public Registration later(long delayTicks, Runnable task) { return () -> {}; }
                @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
                    repeatingRegistrations.incrementAndGet();
                    return () -> {};
                }
            };
        }
        @Override public AsyncExecutor async() { return async; }
        @Override public AsyncExecutor durableAsync() { return Runnable::run; }
        @Override public ListenerRegistry listeners() {
            return listener -> {
                boolean questPresentation = listener instanceof QuestPresentationRuntime;
                if (questPresentation) questPresentationListeners++;
                return () -> {
                    if (questPresentation) questPresentationListeners--;
                };
            };
        }
        @Override public CommandRegistry commands() {
            return new CommandRegistry() {
                @Override public Registration contribute(LiteralArgumentBuilder<CommandSourceStack> node) {
                    command = node;
                    return () -> {};
                }
                @Override public boolean availableImmediately() { return true; }
            };
        }
        @Override public CapabilityRegistry capabilities() {
            return new CapabilityRegistry() {
                @Override public <T> Registration provide(Capability<T> capability, T implementation) {
                    if (capability.equals(HudProvider.CAPABILITY)) hud = (HudProvider) implementation;
                    return () -> {};
                }
                @Override public <T> Optional<T> find(Capability<T> capability) { return Optional.empty(); }
                @Override public <T> Registration watch(
                    Capability<T> capability, Consumer<T> available, Runnable unavailable
                ) {
                    if (!capability.equals(QuestRuntime.CAPABILITY)) return () -> {};
                    questAvailable = runtime -> available.accept(capability.type().cast(runtime));
                    questUnavailable = unavailable;
                    if (questRuntime != null) questAvailable.accept(questRuntime);
                    return () -> {
                        questAvailable = ignored -> {};
                        questUnavailable = () -> {};
                    };
                }
                @Override public Set<String> availableIds() { return Set.of(); }
            };
        }

        private void replaceQuestRuntime(QuestRuntime next) {
            if (questRuntime != null) questUnavailable.run();
            questRuntime = next;
            if (next != null) questAvailable.accept(next);
        }
        @Override public RuntimeMaterializerRegistry runtimeMaterializers() {
            return candidate -> { materializer = candidate; return () -> {}; };
        }
        @Override public FrameRegistry frames() {
            return (type, handler) -> { frames.put(type, handler); return () -> frames.remove(type); };
        }
        @Override public ModuleRegistry modules() {
            return new ModuleRegistry() {
                @Override public boolean isEnabled(String id) { return false; }
                @Override public Optional<String> version(String id) { return Optional.empty(); }
                @Override public Set<String> enabledIds() { return Set.of(); }
            };
        }
        @Override public void send(String frame) {
            sendAttempts++;
            throw new IllegalStateException("Engine offline");
        }
        @Override public boolean sendMapBatch(
            String replacementKey, List<String> frames, MapBatchDelivery delivery
        ) {
            sendAttempts++;
            throw new IllegalStateException("Engine offline");
        }
    }

    private static final class QueuedExecutor implements AsyncExecutor {
        private final Queue<Runnable> tasks = new ArrayDeque<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        private void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }

    private static final class RuntimeSource implements QuestRuntime {
        private int activeSubscriptions;

        @Override public PlayerProjection projection(UUID playerId) {
            return new PlayerProjection(Optional.empty(), 0);
        }
        @Override public Optional<PlayerProjection> cachedProjection(UUID playerId) { return Optional.empty(); }
        @Override public Optional<String> objectiveLine(UUID playerId, String questAlias, String objectiveAlias) {
            return Optional.empty();
        }
        @Override public Optional<String> cachedObjectiveLine(UUID playerId, String questAlias, String objectiveAlias) {
            return Optional.empty();
        }
        @Override public Registration subscribe(Consumer<ProjectionUpdate> consumer) {
            activeSubscriptions++;
            return () -> activeSubscriptions--;
        }
    }
}
