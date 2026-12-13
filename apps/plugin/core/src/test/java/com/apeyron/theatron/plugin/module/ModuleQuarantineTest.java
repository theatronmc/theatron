package com.apeyron.theatron.plugin.module;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.plugin.BuildIdentity;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.plugin.PluginMock;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;

final class ModuleQuarantineTest {
    private static final Capability<Runnable> THROWING_CAPABILITY =
        new Capability<>("test:throwing", Runnable.class);
    private static final Capability<Runnable> FAILED_ENABLE_CAPABILITY =
        new Capability<>("test:failed-enable", Runnable.class);
    private static final Capability<Runnable> IMMEDIATE_CAPABILITY =
        new Capability<>("test:immediate", Runnable.class);
    private static final AtomicInteger HEALTHY_CALLS = new AtomicInteger();
    private static final AtomicInteger SPECIFIC_EVENT_CALLS = new AtomicInteger();

    private PluginMock plugin;
    private ServerMock server;
    private ModuleManager manager;

    @BeforeEach
    void setUp() throws IOException {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("Theatron");
        manager = new ModuleManager(plugin, ignored -> {});
        HEALTHY_CALLS.set(0);
        SPECIFIC_EVENT_CALLS.set(0);
        Path modules = plugin.getDataFolder().toPath().resolve("modules");
        Files.createDirectories(modules);
        writeModule(modules.resolve("throwing.jar"), "throwing", ThrowingModule.class);
        writeModule(modules.resolve("healthy.jar"), "healthy", HealthyModule.class);
    }

    @AfterEach
    void tearDown() {
        manager.close();
        MockBukkit.unmock();
    }

    @Test
    void repeatedFrameFailuresQuarantineOnlyTheResponsibleModule() throws Exception {
        ModuleManagerTestSupport.loadAndWait(manager, java.util.Map.of());
        assertEquals(2, manager.enabledIds().size());
        assertTrue(manager.findCapability(THROWING_CAPABILITY).isPresent());

        manager.dispatch("canary.tick", new JsonObject());
        manager.dispatch("canary.tick", new JsonObject());
        assertTrue(manager.enabledIds().contains("throwing"));

        manager.dispatch("canary.tick", new JsonObject());

        assertFalse(manager.enabledIds().contains("throwing"));
        assertTrue(manager.enabledIds().contains("healthy"));
        assertTrue(manager.findCapability(THROWING_CAPABILITY).isEmpty());
        assertTrue(manager.quarantinedReasons().get("throwing").contains("canary.tick"));
        assertEquals(3, HEALTHY_CALLS.get());

        manager.dispatch("canary.tick", new JsonObject());
        assertEquals(4, HEALTHY_CALLS.get());
    }

    @Test
    void failedEnableRollsBackEveryRegistrationFromThePartialModule() throws Exception {
        Path modules = plugin.getDataFolder().toPath().resolve("modules");
        writeModule(modules.resolve("failed-enable.jar"), "failed-enable", FailedEnableModule.class);

        ModuleManagerTestSupport.loadAndWait(manager, java.util.Map.of());

        assertFalse(manager.enabledIds().contains("failed-enable"));
        assertTrue(manager.findCapability(FAILED_ENABLE_CAPABILITY).isEmpty());
        assertFalse(manager.commandNames().contains("failed-enable-command"));
    }

    @Test
    void quarantineFromANetworkThreadHandsLifecycleCleanupToTheMainThread() throws Exception {
        ModuleManagerTestSupport.loadAndWait(manager, java.util.Map.of());

        Thread network = new Thread(() -> {
            manager.dispatch("canary.tick", new JsonObject());
            manager.dispatch("canary.tick", new JsonObject());
            manager.dispatch("canary.tick", new JsonObject());
        }, "test-network-thread");
        network.start();
        network.join();

        assertTrue(manager.enabledIds().contains("throwing"));
        server.getScheduler().performOneTick();
        assertFalse(manager.enabledIds().contains("throwing"));
    }

    @Test
    void linkageErrorsAreAttributedAndQuarantineOnlyTheirOwningModule() throws Exception {
        ModuleManagerTestSupport.loadAndWait(manager, java.util.Map.of());
        assertTrue(manager.enabledIds().containsAll(List.of("throwing", "healthy")));

        for (int attempt = 0; attempt < 3; attempt++) {
            manager.runCallback("throwing", "provider callback", () -> {
                throw new NoSuchMethodError("provider API changed");
            });
        }

        assertFalse(manager.enabledIds().contains("throwing"));
        assertTrue(manager.enabledIds().contains("healthy"));
        assertTrue(manager.quarantinedReasons().get("throwing").contains("NoSuchMethodError"));
    }

    @Test
    void listenerFailuresAreAttributedAndQuarantineTheirOwningModule() throws Exception {
        Path modules = plugin.getDataFolder().toPath().resolve("modules");
        writeModule(modules.resolve("listener-failure.jar"),
            "listener-failure", ListenerFailureModule.class);
        ModuleManagerTestSupport.loadAndWait(manager, java.util.Map.of());

        server.addPlayer("One");
        server.addPlayer("Two");
        server.addPlayer("Three");

        assertFalse(manager.enabledIds().contains("listener-failure"));
        assertTrue(manager.quarantinedReasons().get("listener-failure").contains("listener onJoin"));
    }

    @Test
    void sharedHandlerListsDoNotDispatchBaseEventsToSubtypeListeners() throws Exception {
        Path modules = plugin.getDataFolder().toPath().resolve("modules");
        writeModule(modules.resolve("specific-listener.jar"),
            "specific-listener", SpecificEventModule.class);
        ModuleManagerTestSupport.loadAndWait(manager, java.util.Map.of());

        server.getPluginManager().callEvent(new SharedBaseEvent());
        server.getPluginManager().callEvent(new SharedBaseEvent());
        server.getPluginManager().callEvent(new SharedBaseEvent());

        assertTrue(manager.enabledIds().contains("specific-listener"));
        assertFalse(manager.quarantinedReasons().containsKey("specific-listener"));
        assertEquals(0, SPECIFIC_EVENT_CALLS.get());

        server.getPluginManager().callEvent(new SharedSpecificEvent());
        assertEquals(1, SPECIFIC_EVENT_CALLS.get());
    }

    @Test
    void immediateCapabilityFailuresRequestedDuringEnableAreNotLost() throws Exception {
        Path modules = plugin.getDataFolder().toPath().resolve("modules");
        writeModule(modules.resolve("enable-callback-failure.jar"),
            "enable-callback-failure", EnableCallbackFailureModule.class);
        manager.provideCapability(IMMEDIATE_CAPABILITY, () -> {});

        ModuleManagerTestSupport.loadAndWait(manager, java.util.Map.of());
        assertTrue(manager.enabledIds().contains("enable-callback-failure"));
        server.getScheduler().performOneTick();

        assertFalse(manager.enabledIds().contains("enable-callback-failure"));
        assertTrue(manager.quarantinedReasons().containsKey("enable-callback-failure"));
    }

    private static void writeModule(Path path, String id, Class<?> mainClass) throws IOException {
        String descriptor = """
            id: %s
            name: %s
            version: 1.0.0
            main: %s
            api: 1
            requires-modules: []
            soft-depends-modules: []
            requires-plugins: []
            provides: []
            target: %s
            minecraft-versions: [\"%s\"]
            hot-unload: true
            """.formatted(id, id, mainClass.getName(), BuildIdentity.target(), BuildIdentity.minecraftVersion());
        try (JarOutputStream jar = new JarOutputStream(Files.newOutputStream(path))) {
            jar.putNextEntry(new JarEntry("theatron-module.yml"));
            jar.write(descriptor.getBytes(StandardCharsets.UTF_8));
            jar.closeEntry();
        }
    }

    public static final class ThrowingModule implements TheatronModule {
        private ModuleContext context;

        @Override public void onLoad(ModuleContext context) {
            this.context = context;
        }

        @Override public void onEnable() {
            context.capabilities().provide(THROWING_CAPABILITY, () -> {});
            context.frames().on("canary.tick", ignored -> {
                throw new IllegalStateException("canary frame failure");
            });
        }

        @Override public void onDisable() {}
    }

    public static final class HealthyModule implements TheatronModule {
        private ModuleContext context;

        @Override public void onLoad(ModuleContext context) {
            this.context = context;
        }

        @Override public void onEnable() {
            context.frames().on("canary.tick", ignored -> HEALTHY_CALLS.incrementAndGet());
        }

        @Override public void onDisable() {}
    }

    public static final class FailedEnableModule implements TheatronModule {
        private ModuleContext context;

        @Override public void onLoad(ModuleContext context) {
            this.context = context;
        }

        @Override public void onEnable() {
            context.capabilities().provide(FAILED_ENABLE_CAPABILITY, () -> {});
            context.commands().contribute(
                com.mojang.brigadier.builder.LiteralArgumentBuilder.literal("failed-enable-command"));
            throw new IllegalStateException("enable failed after registration");
        }

        @Override public void onDisable() {}
    }

    public static final class ListenerFailureModule implements TheatronModule, Listener {
        private ModuleContext context;

        @Override public void onLoad(ModuleContext context) { this.context = context; }
        @Override public void onEnable() { context.listeners().register(this); }
        @Override public void onDisable() {}

        @EventHandler
        public void onJoin(PlayerJoinEvent ignored) {
            throw new IllegalStateException("listener failed");
        }
    }

    public static final class SpecificEventModule implements TheatronModule, Listener {
        private ModuleContext context;

        @Override public void onLoad(ModuleContext context) { this.context = context; }
        @Override public void onEnable() { context.listeners().register(this); }
        @Override public void onDisable() {}

        @EventHandler
        public void onSpecific(SharedSpecificEvent ignored) {
            SPECIFIC_EVENT_CALLS.incrementAndGet();
        }
    }

    public static class SharedBaseEvent extends Event {
        private static final HandlerList HANDLERS = new HandlerList();

        @Override public HandlerList getHandlers() { return HANDLERS; }
        public static HandlerList getHandlerList() { return HANDLERS; }
    }

    public static final class SharedSpecificEvent extends SharedBaseEvent {
        @Override public HandlerList getHandlers() { return SharedBaseEvent.getHandlerList(); }
        public static HandlerList getHandlerList() { return SharedBaseEvent.getHandlerList(); }
    }

    public static final class EnableCallbackFailureModule implements TheatronModule {
        private ModuleContext context;

        @Override public void onLoad(ModuleContext context) { this.context = context; }
        @Override public void onEnable() {
            for (int attempt = 0; attempt < 3; attempt++) {
                context.capabilities().watch(IMMEDIATE_CAPABILITY, ignored -> {
                    throw new IllegalStateException("immediate capability callback failed");
                }, () -> {});
            }
        }
        @Override public void onDisable() {}
    }
}
