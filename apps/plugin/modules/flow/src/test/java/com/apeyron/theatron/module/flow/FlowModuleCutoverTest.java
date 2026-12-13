package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.*;
import com.apeyron.theatron.api.conversation.ConversationProvider;
import com.apeyron.theatron.api.player.PlayerReadContract;
import com.apeyron.theatron.api.region.RuntimeRegionRuntime;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerRegistry;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.lang.reflect.Proxy;
import java.nio.file.Path;
import java.util.*;
import java.util.function.Consumer;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.*;

final class FlowModuleCutoverTest {
    @BeforeEach void startPaper() { MockBukkit.mock(); }
    @AfterEach void stopPaper() { MockBukkit.unmock(); }

    @Test
    void registersOnlyScopedRuntimeAndInertBookSupport(@TempDir Path folder) throws Exception {
        List<RuntimeMaterializer> materializers = new ArrayList<>();
        List<Object> listeners = new ArrayList<>();
        Map<String, Object> providers = new HashMap<>();
        providers.put(ConversationProvider.CAPABILITY.id(), Proxy.newProxyInstance(
            getClass().getClassLoader(), new Class<?>[]{ConversationProvider.class},
            (proxy, method, args) -> { throw new AssertionError("No Conversation executes at module enable"); }));
        providers.put(RuntimeRegionRuntime.CAPABILITY.id(), Proxy.newProxyInstance(
            getClass().getClassLoader(), new Class<?>[]{RuntimeRegionRuntime.class},
            (proxy, method, args) -> {
                if (method.getName().equals("onMembership")) return (Registration) () -> {};
                throw new AssertionError("No Region mutation at module enable");
            }));
        CapabilityRegistry capabilities = new CapabilityRegistry() {
            public <T> Registration provide(Capability<T> capability, T implementation) {
                providers.put(capability.id(), implementation);
                return () -> providers.remove(capability.id());
            }
            public <T> Optional<T> find(Capability<T> capability) {
                return Optional.ofNullable(capability.type().cast(providers.get(capability.id())));
            }
            public <T> Registration watch(Capability<T> capability, Consumer<T> available, Runnable unavailable) {
                return () -> {};
            }
            public Set<String> availableIds() { return providers.keySet(); }
        };
        MainThread scheduler = new MainThread() {
            public void execute(Runnable task) { task.run(); }
            public Registration later(long ticks, Runnable task) { return () -> {}; }
            public Registration repeating(long delay, long period, Runnable task) { return () -> {}; }
        };
        ModuleContext context = (ModuleContext) Proxy.newProxyInstance(
            getClass().getClassLoader(), new Class<?>[]{ModuleContext.class},
            (proxy, method, args) -> switch (method.getName()) {
                case "dataFolder" -> folder.toFile();
                case "logger" -> Logger.getLogger("flow-cutover");
                case "capabilities" -> capabilities;
                case "mainThread" -> scheduler;
                case "durableAsync", "async" -> (com.apeyron.theatron.api.AsyncExecutor) task -> task.run();
                case "listeners" -> (ListenerRegistry) listener -> {
                    listeners.add(listener); return () -> listeners.remove(listener);
                };
                case "runtimeMaterializers" -> (RuntimeMaterializerRegistry) materializer -> {
                    materializers.add(materializer); return () -> materializers.remove(materializer);
                };
                default -> throw new AssertionError("Unexpected module boundary: " + method.getName());
            });
        FlowModule module = new FlowModule();
        module.onLoad(context);
        module.onEnable();
        var player = MockBukkit.getMock().addPlayer();
        var permission = player.addAttachment(MockBukkit.createMockPlugin());
        permission.setPermission("theatron.fixture.read", true);
        PlayerReadContract reads;
        try {
            reads = capabilities.require(PlayerReadContract.CAPABILITY);
            assertTrue(reads.hasPermission(player.getUniqueId(), "theatron.fixture.read"));
            permission.setPermission("theatron.fixture.read", false);
            assertFalse(reads.hasPermission(player.getUniqueId(), "theatron.fixture.read"));
            player.setHealth(6.25);
            assertEquals(6.25, reads.health(player.getUniqueId()));
            assertEquals(List.of("theatron:flow.scoped", "theatron:flow.book"), materializers.stream()
                .flatMap(item -> item.descriptor().resources().stream()).map(kind -> kind.kind()).toList());
            assertEquals(3, listeners.size(), "Scoped gameplay and public extension event listeners are registered");
            assertTrue(providers.containsKey(com.apeyron.theatron.api.flow.BlockEventsExtensionContract.CAPABILITY.id()));
        } finally { module.onDisable(); }
        assertTrue(materializers.isEmpty());
        assertTrue(listeners.isEmpty());
        assertFalse(providers.containsKey(com.apeyron.theatron.api.flow.BlockEventsExtensionContract.CAPABILITY.id()));
        assertTrue(capabilities.find(PlayerReadContract.CAPABILITY).isEmpty(), "Disable revokes player reads");
        assertThrows(IllegalStateException.class,
            () -> reads.hasPermission(player.getUniqueId(), "theatron.fixture.read"),
            "Retained read handle must fail after module disable, not return denied permission");
        assertThrows(IllegalStateException.class, () -> reads.health(player.getUniqueId()),
            "Retained health handle must fail after module disable, not return zero");
    }
}
