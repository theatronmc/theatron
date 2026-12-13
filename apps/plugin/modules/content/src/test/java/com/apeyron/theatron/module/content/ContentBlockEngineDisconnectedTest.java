package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.CapabilityRegistry;
import com.apeyron.theatron.api.CommandRegistry;
import com.apeyron.theatron.api.FrameRegistry;
import com.apeyron.theatron.api.ListenerRegistry;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.MapBatchDelivery;
import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.ModuleRegistry;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.ContentProvider;
import com.apeyron.theatron.api.content.CustomBlockReadContract;
import com.apeyron.theatron.api.content.CustomBlockStateContract;
import com.apeyron.theatron.api.content.CustomBlockStateContract.Changed;
import com.apeyron.theatron.api.content.CustomBlockStateContract.Request;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerRegistry;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.google.gson.JsonObject;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.configuration.ConfigurationSection;
import org.bukkit.configuration.file.YamlConfiguration;
import org.bukkit.entity.Item;
import org.bukkit.event.HandlerList;
import org.bukkit.event.block.Action;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerItemDamageEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.plugin.Plugin;
import org.bukkit.util.Vector;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.EntityMock;
import org.mockbukkit.mockbukkit.entity.ItemEntityMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;

import java.io.File;
import java.lang.reflect.Field;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Sprint 134 Ticket 13: custom blocks with the Engine connection down. The kernel models the link through the module context:
 * a module's frames go out through {@link ModuleContext#send} (the kernel's {@code LinkClient} drops them while no socket is
 * linked) and the Engine's frames come in only through {@link ModuleContext#frames}. Here the whole Content module runs on a
 * context whose link is down from the start: every send is refused (and counted) and no frame is ever delivered. A staged
 * deployment is published locally, as a restart without the Engine publishes the last one it holds; then placement, a state
 * change, a restart that reads and reconciles the records again, and a break all run exactly as with the link up, and none of
 * them tries to reach the Engine. The block runtime is also shown to have no path to the Engine at all: it is built from the
 * active content, its journal, the server thread and a logger, and nothing reachable from it holds a module context, a frame
 * registry or a network client.
 */
@org.junit.jupiter.api.Timeout(120)
final class ContentBlockEngineDisconnectedTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);
    /** Stone switched between dark and light 12 by a right click, dropping one gravel when broken without a rule. */
    private static final String LANTERN = ContentBlockStatesTest.LANTERN.replace("\"breakRules\":[]",
        "\"breakRules\":[],\"breakFallback\":" + ContentBlockProfileContractTest.FALLBACK);
    private static final Vector CENTRE_TOP = new Vector(0.5, 1, 0.5);

    private ServerMock server;
    private Plugin plugin;
    private WorldMock world;
    private final Set<UUID> counted = new HashSet<>();

    @BeforeEach void startServer() {
        server = MockBukkit.mock(new RunningServer());
        plugin = MockBukkit.createMockPlugin("TheatronBlocksOffline");
        world = new DropWorld();
        world.setName("offline");
        server.addWorld(world);
        world.loadChunk(0, 0);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    void placementStateChangeRestartAndBreakRunUnchangedWithTheEngineLinkDown(@TempDir Path root) throws Exception {
        Path data = root.resolve("content");
        OfflineContext context = new OfflineContext(data);
        ContentModule module = enable(context);
        // Content's one outbound frame is its capability report, answered to a request frame; no block path waits on a frame.
        assertEquals(Set.of("content.capabilities.request"), context.frames.keySet());
        publish(context);
        context.tick();
        // Whatever the capability report tried at enable was refused; from here on every send would be counted and refused.
        int refused = context.sendAttempts;
        assertTrue(refused <= 1, "at most the capability report: " + refused);

        Block support = world.getBlockAt(2, 63, 2);
        support.setType(Material.STONE);
        Block cell = world.getBlockAt(2, 64, 2);
        Digger player = new Digger(server);
        server.addPlayer(player);
        player.teleport(new Location(world, 0.5, 70, 0.5, 180, 0));
        player.getInventory().setItemInMainHand(context.contract(ContentProvider.CAPABILITY).createItem(KEY, 3));

        // Placement: reserved at the click, committed on a later tick through a real BlockPlaceEvent.
        server.getPluginManager().callEvent(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK,
            player.getInventory().getItemInMainHand(), support, BlockFace.UP, EquipmentSlot.HAND, CENTRE_TOP));
        context.tick();
        context.tick();
        assertEquals(Material.STONE, cell.getType());
        assertEquals(2, player.getInventory().getItemInMainHand().getAmount(), "one item consumed");
        assertEquals(0, context.contract(CustomBlockReadContract.CAPABILITY).at(position(cell)).orElseThrow().stateRevision());

        // A state change through the Extension contract: admitted at once, committed on a later tick, its light placed.
        EffectOperation<Changed> on = context.contract(CustomBlockStateContract.CAPABILITY)
            .change(Request.set(player.getUniqueId(), position(cell), ITEM, 0, "on"));
        for (int tick = 0; tick < 5 && !on.getCompletion().toCompletableFuture().isDone(); tick++) context.tick();
        assertOutcome(AbilityOutcome.APPLIED, on);
        assertEquals(1, context.contract(CustomBlockReadContract.CAPABILITY).at(position(cell)).orElseThrow().stateRevision());
        int lit = litAround(cell);
        assertTrue(lit > 0, "the state's light");
        assertEquals(refused, context.sendAttempts, "placement and the state change sent nothing");

        // A restart with the link still down: the chunk's records are read again and reconciled; the instance resumes as it was.
        module.onDisable();
        OfflineContext restarted = new OfflineContext(data);
        ContentModule again = enable(restarted);
        publish(restarted);
        CustomBlockReadContract reads = restarted.contract(CustomBlockReadContract.CAPABILITY);
        for (int tick = 0; tick < 5 && reads.at(position(cell)).isEmpty(); tick++) restarted.tick();
        assertEquals(1, reads.at(position(cell)).orElseThrow().stateRevision(), "resumed in its state");
        assertEquals(lit, litAround(cell), "its light kept");
        int refusedAgain = restarted.sendAttempts;

        // A break: once, with the profile's drop and its light taken.
        assertTrue(player.breakBlock(cell));
        restarted.tick();
        assertEquals(Material.AIR, cell.getType());
        assertEquals(List.of("minecraft:gravel x1"), newDrops());
        assertTrue(reads.at(position(cell)).isEmpty());
        assertEquals(0, litAround(cell), "its light went with it");
        assertEquals(refusedAgain, restarted.sendAttempts, "reconciliation and the break sent nothing");
        again.onDisable();
    }

    /**
     * The block runtime is built from exactly the active content, its journal, the server thread and a logger, and nothing its
     * classes hold (their fields, transitively, their nested classes included) is a module context, a frame registry, anything of
     * the kernel's link or a network client: no block path can reach the Engine, whatever state the link is in.
     */
    @Test
    void theBlockRuntimeHasNoPathToTheEngine() {
        assertEquals(List.of(List.of(ActiveContentRuntime.class, FileContentBlockJournal.class, MainThread.class, Logger.class)),
            Arrays.stream(ContentBlockRuntime.class.getDeclaredConstructors()).map(constructor -> List.of(constructor.getParameterTypes())).toList());
        Set<Class<?>> seen = new HashSet<>();
        Deque<Class<?>> pending = new ArrayDeque<>(List.of(ContentBlockRuntime.class, FileContentBlockJournal.class,
            BukkitContentBlockListener.class, BukkitContentBlockSupportListener.class, BukkitContentBlockLightListener.class));
        String here = ContentBlockRuntime.class.getPackageName();
        while (!pending.isEmpty()) {
            Class<?> type = pending.pop();
            if (!seen.add(type)) continue;
            for (Field field : type.getDeclaredFields()) {
                for (Class<?> held : classes(field.getGenericType())) {
                    assertFalse(ModuleContext.class.isAssignableFrom(held) || FrameRegistry.class.isAssignableFrom(held)
                            || held.getName().startsWith("com.apeyron.theatron.plugin.") || held.getName().startsWith("java.net."),
                        type.getSimpleName() + "." + field.getName() + " holds " + held.getName());
                    if (held.getPackageName().equals(here)) pending.push(held);
                }
            }
            pending.addAll(Arrays.asList(type.getDeclaredClasses()));
        }
        assertTrue(seen.contains(ContentBlockBreaks.class) && seen.contains(ContentBlockStateChanges.class)
            && seen.contains(ContentBlockReconciliation.class), "every block service was inspected: " + seen);
    }

    /** Every class a field's declared type names, type arguments included. */
    private static List<Class<?>> classes(Type type) {
        List<Class<?>> found = new ArrayList<>();
        if (type instanceof Class<?> plain) {
            found.add(plain.isArray() ? plain.getComponentType() : plain);
        } else if (type instanceof ParameterizedType parameterized) {
            found.addAll(classes(parameterized.getRawType()));
            for (Type argument : parameterized.getActualTypeArguments()) found.addAll(classes(argument));
        }
        return found;
    }

    // ---- The module on a context whose link is down.

    private static ContentModule enable(OfflineContext context) {
        ContentModule module = new ContentModule(StatefulContentFixture.items());
        module.onLoad(context);
        module.onEnable();
        return module;
    }

    /** A staged deployment holding the lantern, published locally through Content's own materializer. */
    private static void publish(OfflineContext context) throws Exception {
        var resource = ContentRuntimeFixture.resource(ContentBlockProfileContractTest.blockItem(LANTERN));
        var prepared = context.materializer.prepare(ContentRuntimeFixture.context(), List.of(resource));
        prepared.apply();
        prepared.publish();
        prepared.awaitDurability();
        prepared.finalizePublication();
        prepared.afterPublish();
    }

    /** The kernel's side of a module with the Engine link down: every frame refused, none ever delivered. */
    private final class OfflineContext implements ModuleContext {
        final File dataFolder;
        final Map<String, Consumer<JsonObject>> frames = new HashMap<>();
        final Map<Capability<?>, Object> provided = new HashMap<>();
        final TickedMain main = new TickedMain();
        RuntimeMaterializer materializer;
        int sendAttempts;

        OfflineContext(Path dataFolder) {
            this.dataFolder = dataFolder.toFile();
            assertTrue(this.dataFolder.isDirectory() || this.dataFolder.mkdirs());
        }

        <T> T contract(Capability<T> capability) {
            T found = capability.type().cast(provided.get(capability));
            assertNotNull(found, capability.toString());
            return found;
        }

        /** One server tick: whatever Content scheduled for it runs. */
        void tick() {
            server.getScheduler().performOneTick();
            main.advance();
        }

        @Override public String moduleId() { return "content"; }
        @Override public Logger logger() { return Logger.getLogger("content-block-engine-disconnected-test"); }
        @Override public File dataFolder() { return dataFolder; }
        @Override public ConfigurationSection config() { return new YamlConfiguration(); }
        @Override public MainThread mainThread() { return main; }
        @Override public AsyncExecutor async() { return Runnable::run; }
        @Override public ListenerRegistry listeners() {
            return listener -> {
                server.getPluginManager().registerEvents(listener, plugin);
                return () -> HandlerList.unregisterAll(listener);
            };
        }
        @Override public CommandRegistry commands() {
            return new CommandRegistry() {
                @Override public Registration contribute(LiteralArgumentBuilder<CommandSourceStack> node) { return () -> {}; }
                @Override public boolean availableImmediately() { return true; }
            };
        }
        @Override public CapabilityRegistry capabilities() {
            return new CapabilityRegistry() {
                @Override public <T> Registration provide(Capability<T> capability, T implementation) {
                    provided.put(capability, implementation);
                    return () -> provided.remove(capability);
                }
                @Override public <T> Optional<T> find(Capability<T> capability) { return Optional.empty(); }
                @Override public <T> Registration watch(Capability<T> capability, Consumer<T> available, Runnable unavailable) {
                    return () -> {};
                }
                @Override public Set<String> availableIds() { return Set.of(); }
            };
        }
        @Override public RuntimeMaterializerRegistry runtimeMaterializers() {
            return candidate -> {
                materializer = candidate;
                return () -> {};
            };
        }
        @Override public FrameRegistry frames() {
            return (type, handler) -> {
                frames.put(type, handler);
                return () -> frames.remove(type);
            };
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
            throw new IllegalStateException("The Engine link is down");
        }
        @Override public boolean sendMapBatch(String replacementKey, List<String> frames, MapBatchDelivery delivery) {
            sendAttempts++;
            throw new IllegalStateException("The Engine link is down");
        }
    }

    /**
     * The server thread: work handed to it on the server thread runs at once (the materializer waits for it); later and repeating
     * work waits for its tick and runs oldest first.
     */
    private static final class TickedMain implements MainThread {
        private final List<Timer> timers = new ArrayList<>();
        private long tick;
        private long sequence;

        private final class Timer implements Registration {
            final long order = sequence++;
            final long period;
            final Runnable task;
            long due;
            boolean cancelled;

            Timer(long due, long period, Runnable task) { this.due = due; this.period = period; this.task = task; }

            @Override public void close() { cancelled = true; }
        }

        @Override public void execute(Runnable task) {
            if (!Bukkit.isPrimaryThread()) throw new IllegalStateException("this test hands the server thread nothing off-thread");
            task.run();
        }

        @Override public Registration later(long delayTicks, Runnable task) { return add(new Timer(tick + Math.max(1, delayTicks), 0, task)); }

        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            return add(new Timer(tick + Math.max(1, delayTicks), Math.max(1, periodTicks), task));
        }

        private Timer add(Timer timer) {
            timers.add(timer);
            return timer;
        }

        void advance() {
            tick++;
            List<Timer> due = timers.stream().filter(timer -> !timer.cancelled && timer.due <= tick)
                .sorted(Comparator.comparingLong(timer -> timer.order)).toList();
            for (Timer timer : due) {
                if (timer.cancelled) continue;
                if (timer.period > 0) timer.due += timer.period;
                else timer.cancelled = true;
                timer.task.run();
            }
            timers.removeIf(timer -> timer.cancelled);
        }
    }

    /** MockBukkit implements everything Content's disable asks of the server but {@code isStopping}: this server is running. */
    static final class RunningServer extends ServerMock {
        @Override public boolean isStopping() { return false; }
    }

    /** A player whose item damage raises {@code PlayerItemDamageEvent}, as Paper's does. */
    private static final class Digger extends PlayerMock {
        Digger(ServerMock server) { super(server, "offline-player"); }

        @Override public void damageItemStack(EquipmentSlot slot, int amount) {
            Bukkit.getPluginManager().callEvent(new PlayerItemDamageEvent(this, getInventory().getItem(slot), amount));
        }
    }

    /** Paper makes a drop's {@code Item} without adding it; MockBukkit cannot add one later. This world does both. */
    private final class DropWorld extends WorldMock {
        @Override public <T extends org.bukkit.entity.Entity> T createEntity(Location location, Class<T> type) {
            if (type != Item.class) return super.createEntity(location, type);
            ItemEntityMock item = new ItemEntityMock(server, UUID.randomUUID(), new ItemStack(Material.STONE));
            item.setLocation(location);
            return type.cast(item);
        }

        @Override public <T extends org.bukkit.entity.Entity> T addEntity(T entity) {
            server.registerEntity((EntityMock) entity);
            return entity;
        }
    }

    // ---- Helpers.

    /** Content's light cells beside {@code cell}. */
    private static int litAround(Block cell) {
        int lit = 0;
        for (BlockFace face : List.of(BlockFace.NORTH, BlockFace.EAST, BlockFace.SOUTH, BlockFace.WEST, BlockFace.UP, BlockFace.DOWN))
            if (cell.getRelative(face).getType() == Material.LIGHT) lit++;
        return lit;
    }

    /** The items dropped since the last call, as {@code material xAmount}. */
    private List<String> newDrops() {
        List<String> found = new ArrayList<>();
        for (Item item : world.getEntitiesByClass(Item.class)) {
            if (!counted.add(item.getUniqueId())) continue;
            found.add(item.getItemStack().getType().getKey() + " x" + item.getItemStack().getAmount());
        }
        return found;
    }

    private static void assertOutcome(AbilityOutcome expected, EffectOperation<Changed> operation) {
        Changed changed = operation.getCompletion().toCompletableFuture().getNow(null);
        assertNotNull(changed, "completed");
        assertEquals(expected, changed.outcome(), changed.detail());
    }

    private static BlockPosition position(Block block) { return ContentBlockRuntime.position(block); }
}
