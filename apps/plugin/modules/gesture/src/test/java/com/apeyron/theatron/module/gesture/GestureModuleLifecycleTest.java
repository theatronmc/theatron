package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.CapabilityRegistry;
import com.apeyron.theatron.api.CommandRegistry;
import com.apeyron.theatron.api.FrameRegistry;
import com.apeyron.theatron.api.ListenerRegistry;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.ModuleRegistry;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.gesture.GestureHandle;
import com.apeyron.theatron.api.gesture.GestureOutcome;
import com.apeyron.theatron.api.gesture.GestureProvider;
import com.apeyron.theatron.api.gesture.GestureRequest;
import com.apeyron.theatron.api.gesture.RenderTarget;
import com.apeyron.theatron.api.gesture.ViewPolicy;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerRegistry;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import java.io.File;
import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.logging.Logger;
import org.bukkit.Bukkit;
import org.bukkit.Server;
import org.bukkit.configuration.ConfigurationSection;
import org.bukkit.permissions.Permission;
import org.bukkit.permissions.PermissionDefault;
import org.bukkit.plugin.PluginManager;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.MockedStatic;
import org.mockito.Mockito;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * {@code onEnable} always wires the compiled runtime now (ADR-0111): these tests exercise the
 * module lifecycle through the real {@link TargetGesturePackets} registration path, mocking only
 * the static Bukkit surface {@link TargetGesturePackets}'s constructor and
 * {@link GestureAudience#bukkit()} touch before any request is ever admitted.
 */
final class GestureModuleLifecycleTest {
    @BeforeAll
    static void installPacketEventsFixture() { TargetPacketFixture.install(); }

    @Test
    void publishesTheCapabilityOnlyWhileTheModuleIsEnabled() throws Exception {
        TestCapabilities capabilities = new TestCapabilities();
        GestureModule module = new GestureModule();
        module.onLoad(new TestContext(capabilities));

        assertFalse(capabilities.find(GestureProvider.CAPABILITY).isPresent());

        try (MockedStatic<Bukkit> bukkit = mockBukkit()) {
            module.onEnable();
            assertTrue(capabilities.find(GestureProvider.CAPABILITY).isPresent());
            assertTrue(capabilities.find(com.apeyron.theatron.api.gesture.GestureEffectsContract.CAPABILITY).isPresent());

            module.onDisable();
            assertFalse(capabilities.find(GestureProvider.CAPABILITY).isPresent());
            assertFalse(capabilities.find(com.apeyron.theatron.api.gesture.GestureEffectsContract.CAPABILITY).isPresent());
        }
    }

    @Test
    void grantsTheEmotePermissionToEveryoneAndContributesTheEmoteCommandOnlyWhileEnabled() throws Exception {
        TestContext context = new TestContext(new TestCapabilities());
        GestureModule module = new GestureModule();
        module.onLoad(context);
        PluginManager plugins = Mockito.mock(PluginManager.class);

        try (MockedStatic<Bukkit> bukkit = mockBukkit(plugins)) {
            module.onEnable();
            ArgumentCaptor<Permission> registered = ArgumentCaptor.forClass(Permission.class);
            Mockito.verify(plugins).addPermission(registered.capture());
            assertEquals("theatron.gesture.emote", registered.getValue().getName());
            assertEquals(PermissionDefault.TRUE, registered.getValue().getDefault(),
                "an undeclared node is operator-only; every player may emote unless an operator denies it");
            assertEquals(Set.of("emote"), context.commands().contributed.keySet(), "the spike and diagnostics commands are gone");
            Mockito.verify(plugins, Mockito.never()).removePermission(Mockito.any(Permission.class));

            module.onDisable();
            Mockito.verify(plugins).removePermission(registered.getValue());
            assertTrue(context.commands().contributed.isEmpty());
        }
    }

    @Test
    void publishedProviderRefusesARequestWithNoLoadedPackAndPublishesNoSideEffects() throws Exception {
        TestCapabilities capabilities = new TestCapabilities();
        GestureModule module = new GestureModule();
        module.onLoad(new TestContext(capabilities));

        try (MockedStatic<Bukkit> bukkit = mockBukkit()) {
            module.onEnable();
            GestureProvider published = capabilities.find(GestureProvider.CAPABILITY).orElseThrow();
            Set<String> capabilitiesBeforeRequest = capabilities.availableIds();

            GestureOutcome outcome = published.request(validSpikeRequest());

            assertEquals(GestureOutcome.Status.REFUSED_RENDERER_UNAVAILABLE, outcome.status(),
                "no compiled Gesture pack has ever been published, so the runtime refuses");
            assertEquals(GestureHandle.Status.REFUSED, outcome.handle().status());
            assertTrue(outcome.handle().terminal());
            outcome.handle().close();
            outcome.handle().close();
            assertEquals(GestureHandle.Status.REFUSED, outcome.handle().status());
            assertSame(published, capabilities.find(GestureProvider.CAPABILITY).orElseThrow());
            assertEquals(capabilitiesBeforeRequest, capabilities.availableIds(),
                "a refused request must not publish renderer or transport side effects");

            module.onDisable();
            assertTrue(capabilities.availableIds().isEmpty());
        }
    }

    private static MockedStatic<Bukkit> mockBukkit() { return mockBukkit(Mockito.mock(PluginManager.class)); }

    /**
     * {@link TargetGesturePackets}'s constructor asserts the exact Bukkit server version, and the
     * compiled runtime's Bukkit-backed audience checks {@code isPrimaryThread()} before admitting
     * any request; both need a Bukkit server that does not exist in this unit test. The emote
     * permission is declared through the plugin manager, and a Bukkit {@link Permission}
     * recalculates its subscribers through the server as it is built.
     */
    private static MockedStatic<Bukkit> mockBukkit(PluginManager plugins) {
        MockedStatic<Bukkit> bukkit = Mockito.mockStatic(Bukkit.class);
        bukkit.when(Bukkit::getMinecraftVersion)
            .thenReturn(System.getProperty("theatron.minecraft-version"));
        bukkit.when(Bukkit::isPrimaryThread).thenReturn(true);
        Server server = Mockito.mock(Server.class);
        Mockito.when(server.getPluginManager()).thenReturn(plugins);
        bukkit.when(Bukkit::getServer).thenReturn(server);
        bukkit.when(Bukkit::getPluginManager).thenReturn(plugins);
        return bukkit;
    }

    static GestureRequest validSpikeRequest() {
        UUID npcId = UUID.fromString("10000000-0000-0000-0000-000000000001");
        UUID entityId = UUID.fromString("20000000-0000-0000-0000-000000000002");
        UUID worldId = UUID.fromString("30000000-0000-0000-0000-000000000003");
        UUID viewerId = UUID.fromString("00000000-0000-0000-0000-0000000000a1");
        RenderTarget.VisibleMetadata metadata = new RenderTarget.VisibleMetadata(
            false, false, false, false, false, false, false, false,
            300, 1, Optional.empty(), false, false, true, "STANDING", Optional.empty(), 0,
            false, RenderTarget.EquipmentSlot.NONE, 20, 0, 0, 0, 0,
            RenderTarget.MainHand.RIGHT, Optional.empty(), Optional.empty(), Set.of(), Set.of());
        RenderTarget target = new RenderTarget(
            new RenderTarget.Npc("scene:npc", npcId), 120, entityId,
            new RenderTarget.WorldIdentity(worldId, "minecraft:overworld"),
            new RenderTarget.Transform(0, 64, 0, 0, 0),
            new RenderTarget.BodyOrientation(0, 0, 0), metadata, emptyEquipment(), 7);
        return new GestureRequest(com.apeyron.theatron.api.gesture.GestureIds.TALK, target, ViewPolicy.PRIVATE, Set.of(viewerId));
    }

    private static Map<RenderTarget.EquipmentSlot, RenderTarget.EquipmentItem> emptyEquipment() {
        EnumMap<RenderTarget.EquipmentSlot, RenderTarget.EquipmentItem> equipment =
            new EnumMap<>(RenderTarget.EquipmentSlot.class);
        for (RenderTarget.EquipmentSlot slot : RenderTarget.EquipmentSlot.values()) {
            if (slot != RenderTarget.EquipmentSlot.NONE) {
                equipment.put(slot, RenderTarget.EquipmentItem.empty());
            }
        }
        return equipment;
    }

    static final class TestCapabilities implements CapabilityRegistry {
        private final LinkedHashMap<Capability<?>, Object> values = new LinkedHashMap<>();

        @Override
        public <T> Registration provide(Capability<T> capability, T implementation) {
            values.put(capability, implementation);
            return () -> values.remove(capability, implementation);
        }

        @Override
        public <T> Optional<T> find(Capability<T> capability) {
            return Optional.ofNullable(capability.type().cast(values.get(capability)));
        }

        @Override
        public <T> Registration watch(Capability<T> capability, Consumer<T> available, Runnable unavailable) {
            find(capability).ifPresent(available);
            return () -> { };
        }

        @Override
        public Set<String> availableIds() {
            return values.keySet().stream().map(Capability::id).collect(java.util.stream.Collectors.toSet());
        }
    }

    private static final MainThread TEST_MAIN_THREAD = new MainThread() {
        @Override public void execute(Runnable task) { task.run(); }
        @Override public Registration later(long delayTicks, Runnable task) { return () -> { }; }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            return () -> { };
        }
    };

    /** Records the module's contributions by literal until their registration is closed, as the kernel revokes them. */
    private static final class TestCommands implements CommandRegistry {
        final Map<String, LiteralArgumentBuilder<CommandSourceStack>> contributed = new LinkedHashMap<>();
        @Override public Registration contribute(LiteralArgumentBuilder<CommandSourceStack> node) {
            contributed.put(node.getLiteral(), node);
            return () -> contributed.remove(node.getLiteral(), node);
        }
        @Override public boolean availableImmediately() { return true; }
    }

    private record TestContext(CapabilityRegistry capabilities, TestCommands commands) implements ModuleContext {
        TestContext(CapabilityRegistry capabilities) { this(capabilities, new TestCommands()); }
        @Override public String moduleId() { return "gesture"; }
        @Override public Logger logger() { return Logger.getAnonymousLogger(); }
        @Override public File dataFolder() { return new File("build/test-gesture"); }
        @Override public ConfigurationSection config() { return null; }
        @Override public MainThread mainThread() { return TEST_MAIN_THREAD; }
        @Override public AsyncExecutor async() { return null; }
        @Override public ListenerRegistry listeners() { return listener -> () -> { }; }
        @Override public RuntimeMaterializerRegistry runtimeMaterializers() { return materializer -> () -> { }; }
        @Override public FrameRegistry frames() { return null; }
        @Override public ModuleRegistry modules() { return null; }
        @Override public void send(String frame) { }
        @Override public boolean sendMapBatch(String replacementKey, List<String> frames,
            com.apeyron.theatron.api.MapBatchDelivery delivery) { return true; }
    }
}
