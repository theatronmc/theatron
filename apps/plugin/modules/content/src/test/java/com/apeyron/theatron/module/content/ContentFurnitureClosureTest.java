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
import com.apeyron.theatron.api.content.FurnitureEventsContract;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Kind;
import com.apeyron.theatron.api.content.FurnitureReadContract;
import com.apeyron.theatron.api.content.FurnitureStorageContract;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerRegistry;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.google.gson.JsonObject;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.Bukkit;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.configuration.ConfigurationSection;
import org.bukkit.configuration.file.YamlConfiguration;
import org.bukkit.entity.ArmorStand;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Interaction;
import org.bukkit.entity.Item;
import org.bukkit.entity.ItemDisplay;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.HandlerList;
import org.bukkit.event.block.Action;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.entity.EntityDamageEvent;
import org.bukkit.event.inventory.InventoryCloseEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.Inventory;
import org.bukkit.inventory.ItemStack;
import org.bukkit.plugin.Plugin;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.DisabledIf;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;

import java.io.File;
import java.lang.reflect.Field;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.nio.file.Files;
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
import java.util.concurrent.CompletableFuture;
import java.util.function.Consumer;
import java.util.logging.Logger;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * The plugin half of furniture closes cleanly. A maximum profile (a 4×4×4 footprint, all of it blocking cells; eight helper
 * entities; 16 states; 54 slots) is placed, used by six players and removed through the whole Content module, on a context whose
 * Engine link is down from the start, and once Content stops every registration it made and every entity it owned is back to
 * the baseline. The furniture runtime is also shown to have no path to the Engine at all. The budget's clock does not move, so
 * only its 32-change ceiling bounds a tick and every count is exact; disk is synchronous, and its results still come back on a
 * later tick (Content never handles a journal result inside the stack that asked for it).
 */
@org.junit.jupiter.api.Timeout(120)
final class ContentFurnitureClosureTest {
    private static final String KEY = "theatron:grand_cabinet";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);
    /** The anchor: every cell of the profile lies in chunk 0, 0 around it. */
    private static final int AX = 8;
    private static final int AY = 64;
    private static final int AZ = 8;
    private static final int STATES = 16;

    private ServerMock server;
    private Plugin plugin;
    private WorldMock world;

    @BeforeEach void startServer() {
        server = MockBukkit.mock(new ContentBlockEngineDisconnectedTest.RunningServer());
        plugin = MockBukkit.createMockPlugin("TheatronFurnitureClosure");
        world = server.addSimpleWorld("closure");
        world.loadChunk(0, 0);
        for (int x = 0; x <= 15; x++) for (int z = 0; z <= 15; z++) world.getBlockAt(x, AY - 1, z).setType(Material.STONE);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    @DisabledIf("com.apeyron.theatron.module.content.MockBukkitGaps#itemSerialization")
    void aMaximumProfileIsPlacedUsedAndRemovedAndEverythingContentOwnedIsBackToItsBaselineAfterShutdown(@TempDir Path root)
        throws Exception {
        // Every limit at once. The display and one hitbox leave six of the eight helpers for seats: a seventh is refused.
        InvalidRuntimeResourceException seventh = assertThrows(InvalidRuntimeResourceException.class,
            () -> ContentRuntimeFixture.parse(ContentFurnitureProfileContractTest.furnitureItem(KEY, maximum(7))));
        assertTrue(seventh.getMessage().contains("at most 8 helper entities"), seventh.getMessage());

        ClosureContext context = new ClosureContext(root.resolve("content"));
        Counts baseline = context.counts();
        assertEquals(new Counts(0, 0, 0, 0, 0, 0, 0), baseline);
        ContentModule module = new ContentModule(StatefulContentFixture.items());
        module.onLoad(context);
        module.onEnable();
        ContentFurnitureRuntime furniture = field(module, "furniture", ContentFurnitureRuntime.class);
        ContentBlockRuntime blocks = field(module, "blocks", ContentBlockRuntime.class);
        ContentContainerSessions sessions = field(module, "containerSessions", ContentContainerSessions.class);
        blocks.budget().useClock(() -> 0L);
        publish(context);
        context.tick();
        Counts enabled = context.counts();
        int sent = context.sendAttempts;
        assertTrue(sent <= 1, "at most the capability report, refused: " + sent);

        // Placed: one reservation, then one commit unit weighing its 64 barriers and 8 entities, alone in its tick.
        PlayerMock builder = player("builder");
        builder.getInventory().setItemInMainHand(context.contract(ContentProvider.CAPABILITY).createItem(KEY, 2));
        call(new PlayerInteractEvent(builder, Action.RIGHT_CLICK_BLOCK, builder.getInventory().getItemInMainHand(),
            world.getBlockAt(AX, AY - 1, AZ), BlockFace.UP, EquipmentSlot.HAND));
        ContentFurnitureInstance placed = null;
        for (int tick = 0; tick < 6 && (placed = committed(furniture)) == null; tick++) context.tick();
        assertNotNull(placed, "committed within a few ticks");
        UUID id = placed.instanceId();
        ContentFurnitureProfile profile = furniture.profileOf(placed);
        assertEquals(8, profile.helpers());
        assertEquals(54, profile.capacity());
        assertEquals(64, placed.blocking().size());
        assertEquals(8, placed.entities().size(), "the display, the hitbox and six seats: every helper the profile may own");
        assertEquals(1, entities(ItemDisplay.class));
        assertEquals(1, entities(Interaction.class));
        assertEquals(6, entities(ArmorStand.class));
        assertEquals(8, tagged(), "each owned entity tagged with the instance");
        assertEquals(64, barriers());
        assertEquals(1, builder.getInventory().getItemInMainHand().getAmount(), "one Item consumed");
        ContentBlockBudget.TickReport commit = furnitureTicks(blocks).get(0);
        assertEquals(1, commit.lane(ContentBlockBudget.Kind.FURNITURE).units());
        assertEquals(72, commit.lane(ContentBlockBudget.Kind.FURNITURE).changes(), "the first unit of a tick runs whatever it weighs");

        // Used: six players' standing clicks, each moving the state on, the first opening the 54-slot storage, each taking a seat;
        // then ten more clicks bring the state round all 16 to the initial one.
        List<FurnitureEventsContract.Occurrence> changes = new ArrayList<>();
        List<FurnitureEventsContract.Occurrence> removed = new ArrayList<>();
        FurnitureEventsContract events = context.contract(FurnitureEventsContract.CAPABILITY);
        Registration changed = events.subscribe(Kind.STATE_CHANGED, ITEM, changes::add);
        Registration gone = events.subscribe(Kind.REMOVED, ITEM, removed::add);
        Block front = world.getBlockAt(AX, AY, AZ - 1);
        List<PlayerMock> sitters = new ArrayList<>();
        for (String name : List.of("ann", "bea", "cid", "dan", "eve", "fay")) {
            PlayerMock sitter = player(name);
            sitters.add(sitter);
            click(sitter, front);
            settle(context);
        }
        PlayerMock ann = sitters.get(0);
        assertEquals(6, furniture.seats().held());
        for (PlayerMock sitter : sitters) assertTrue(furniture.seats().seated(sitter.getUniqueId()), sitter.getName());
        assertEquals(ann.getUniqueId(), furniture.storage().viewer(id).orElseThrow());
        Inventory view = ann.getOpenInventory().getTopInventory();
        assertEquals(54, view.getSize());
        for (int round = 0; round < STATES - sitters.size(); round++) {
            click(ann, front);
            settle(context);
        }
        FurnitureReadContract reads = context.contract(FurnitureReadContract.CAPABILITY);
        assertEquals(STATES, reads.byInstance(id).orElseThrow().stateRevision());
        assertEquals(Optional.of(state(0)), furniture.instance(id).orElseThrow().state(), "round all sixteen states");
        assertEquals(STATES, changes.size(), "one committed change per click");
        // Full: every slot holds a stack, saved when Ann closes it.
        for (int slot = 0; slot < 54; slot++) view.setItem(slot, new ItemStack(Material.COBBLESTONE, 64));
        call(new InventoryCloseEvent(ann.getOpenInventory()));
        settle(context);
        assertEquals(ContentBackpackStateStore.Condition.HOLDS, furniture.storage().condition(id));

        // A full container refuses the removal: nothing drops, nothing moves.
        PlayerMock gus = player("gus");
        gus.setGameMode(GameMode.SURVIVAL);
        Entity hitbox = world.getEntity(placed.entities().get(1));
        assertTrue(attack(gus, hitbox).isCancelled(), "an owned entity never takes damage");
        settle(context);
        assertTrue(plain(gus.nextActionBar()).contains("Empty this furniture's storage"));
        assertTrue(furniture.instance(id).isPresent());
        assertEquals(8, tagged());
        assertEquals(6, furniture.seats().held());
        assertTrue(world.getEntitiesByClass(Item.class).isEmpty());

        // Emptied through the Extension storage contract, then removed: six sitters put down, 64 barriers and 8 entities gone in
        // one unit, one drop, the container's record discarded.
        CompletableFuture<FurnitureStorageContract.Opened> opened = context.contract(FurnitureStorageContract.CAPABILITY)
            .open(new FurnitureStorageContract.Request(gus.getUniqueId(), id, ITEM)).getCompletion().toCompletableFuture();
        for (int tick = 0; tick < 5 && !opened.isDone(); tick++) context.tick();
        assertTrue(opened.isDone(), "opened within a few ticks");
        assertEquals(AbilityOutcome.APPLIED, opened.join().outcome(), opened.join().detail());
        assertEquals(54, opened.join().slots().getAsInt());
        gus.getOpenInventory().getTopInventory().clear();
        call(new InventoryCloseEvent(gus.getOpenInventory()));
        settle(context);
        assertEquals(ContentBackpackStateStore.Condition.EMPTY, furniture.storage().condition(id));
        assertTrue(attack(gus, hitbox).isCancelled());
        settle(context);
        assertTrue(furniture.instance(id).isEmpty(), "removed");
        for (PlayerMock sitter : sitters) assertFalse(sitter.isInsideVehicle(), "put down: " + sitter.getName());
        assertEquals(0, furniture.seats().held());
        assertEquals(0, tagged());
        assertEquals(0, entities(ArmorStand.class) + entities(Interaction.class) + entities(ItemDisplay.class));
        assertEquals(0, barriers());
        List<Item> drops = List.copyOf(world.getEntitiesByClass(Item.class));
        assertEquals(1, drops.size(), "one drop set");
        assertEquals(1, drops.get(0).getItemStack().getAmount());
        assertTrue(context.contract(ContentProvider.CAPABILITY).createItem(KEY, 1).isSimilar(drops.get(0).getItemStack()));
        assertEquals(1, removed.size());
        assertFalse(Files.exists(root.resolve("content").resolve("backpacks").resolve("records").resolve(id + ".yml")),
            "the empty container's record went with it");
        List<ContentBlockBudget.TickReport> furnitureTicks = furnitureTicks(blocks);
        ContentBlockBudget.TickReport removal = furnitureTicks.get(furnitureTicks.size() - 1);
        assertEquals(72, removal.lane(ContentBlockBudget.Kind.FURNITURE).changes());
        assertEquals(0, furniture.health().cached());
        assertEquals(0, furniture.health().pending());
        assertEquals(0, furniture.storage().open() + furniture.storage().reserved());
        assertTrue(sessions.viewers().isEmpty(), "no container session left");
        Counts running = context.counts();
        changed.close();
        gone.close();

        // Content stops: every registration it made and every timer it started are gone; nothing it owned is left in the world.
        module.onDisable();
        for (int tick = 0; tick < 3; tick++) context.tick();
        Counts stopped = context.counts();
        assertEquals(baseline, stopped, "back to the baseline: " + stopped);
        assertTrue(HandlerList.getRegisteredListeners(plugin).isEmpty());
        assertEquals("closed", furniture.health().state());
        assertEquals(0, tagged());
        assertEquals(sent, context.sendAttempts, "placement, use, removal and shutdown sent nothing");
        System.out.println("furniture closure: baseline " + baseline + ", enabled " + enabled + ", running " + running
            + ", stopped " + stopped + "; helpers " + placed.entities().size() + ", barriers " + placed.blocking().size()
            + ", state changes " + changes.size() + "; furniture lane per tick " + furnitureTicks.stream()
            .map(tick -> tick.lane(ContentBlockBudget.Kind.FURNITURE).units() + "u/" + tick.lane(ContentBlockBudget.Kind.FURNITURE)
                .changes() + "c").collect(Collectors.joining(", ")));
    }

    /**
     * The furniture runtime is built from exactly the active content, the Item factory, its journal, the block runtime whose cells
     * and budget it shares, the server thread and a logger (and Content's container store and session authority), and nothing its
     * classes hold, transitively, is a module context, a frame registry, anything of the kernel's link or a network client: no
     * furniture path (placement, interaction, seats, storage, states, reconciliation, the status view) can reach the Engine.
     */
    @Test
    void theFurnitureRuntimeHasNoPathToTheEngine() {
        assertEquals(Set.of(
                List.of(ActiveContentRuntime.class, ContentItemFactory.class, FileContentFurnitureJournal.class, ContentBlockRuntime.class,
                    MainThread.class, Logger.class),
                List.of(ActiveContentRuntime.class, ContentItemFactory.class, FileContentFurnitureJournal.class, ContentBlockRuntime.class,
                    MainThread.class, Logger.class, ContentBackpackStateStore.class, ContentContainerSessions.class)),
            Arrays.stream(ContentFurnitureRuntime.class.getDeclaredConstructors())
                .map(constructor -> List.<Class<?>>of(constructor.getParameterTypes())).collect(Collectors.toSet()));
        Set<Class<?>> seen = new HashSet<>();
        Deque<Class<?>> pending = new ArrayDeque<>(List.of(ContentFurnitureRuntime.class, FileContentFurnitureJournal.class,
            BukkitContentFurnitureListener.class, BukkitContentFurnitureSeatListener.class, BukkitContentFurnitureStorageListener.class,
            ContentFurnitureStatusCommand.class, FileContentBackpackStateStore.class, ContentContainerSessions.class));
        String here = ContentFurnitureRuntime.class.getPackageName();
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
        for (Class<?> service : List.of(ContentFurnitureInteractions.class, ContentFurnitureEvents.class, ContentFurnitureSeats.class,
            ContentFurnitureStorage.class, ContentFurnitureStates.class, ContentFurnitureReconciliation.class, ContentBlockRuntime.class,
            ContentBlockBudget.class)) {
            assertTrue(seen.contains(service), service.getSimpleName() + " was inspected: " + seen);
        }
    }

    // ---- The profile.

    /** Every limit at once: 64 cells, all blocking; one hitbox over all of them; {@code seats} seats; 16 states in a cycle, one
     * transition leaving each; six rows of storage. */
    private static String maximum(int seats) {
        List<String> cells = new ArrayList<>();
        for (int x = -1; x <= 2; x++) for (int y = 0; y <= 3; y++) for (int z = -1; z <= 2; z++)
            cells.add("{\"x\":" + x + ",\"y\":" + y + ",\"z\":" + z + "}");
        String footprint = "[" + String.join(",", cells) + "]";
        String profile = ContentFurnitureProfileContractTest.profile("fixed", footprint, footprint,
            "[{\"x\":0.5,\"y\":0,\"z\":0.5,\"width\":4,\"height\":4}]");
        List<String> points = List.of(seat(-1, -1, 0), seat(0, -1, 0), seat(1, -1, 0), seat(2, -1, 0), seat(-1, 2, 4), seat(2, 2, 4),
            seat(0, 2, 4), seat(1, 2, 4));
        profile = with(profile, "seats", "[" + String.join(",", points.subList(0, seats)) + "]");
        profile = with(profile, "storage", "{\"rows\":6}");
        List<String> states = new ArrayList<>();
        List<String> transitions = new ArrayList<>();
        for (int index = 0; index < STATES; index++) {
            states.add("{\"key\":\"" + state(index) + "\",\"interaction\":true,\"seats\":true,\"storage\":true}");
            transitions.add("{\"from\":\"" + state(index) + "\",\"to\":\"" + state((index + 1) % STATES) + "\"}");
        }
        profile = with(profile, "states", "[" + String.join(",", states) + "]");
        profile = with(profile, "initialState", "\"" + state(0) + "\"");
        return with(profile, "transitions", "[" + String.join(",", transitions) + "]");
    }

    private static String state(int index) { return String.format("cabinet:s%02d", index); }

    private static String seat(int x, int z, int facing) {
        return "{\"x\":" + x + ",\"y\":0.5,\"z\":" + z + ",\"facing\":" + facing + "}";
    }

    private static String with(String profile, String field, String value) {
        return profile.substring(0, profile.length() - 1) + ",\"" + field + "\":" + value + "}";
    }

    /** The grand cabinet, published locally through Content's own materializer, as a restart without the Engine publishes. */
    private static void publish(ClosureContext context) throws Exception {
        var resource = ContentRuntimeFixture.resource(ContentFurnitureProfileContractTest.furnitureItem(KEY, maximum(6)));
        var prepared = context.materializer.prepare(ContentRuntimeFixture.context(), List.of(resource));
        prepared.apply();
        prepared.publish();
        prepared.awaitDurability();
        prepared.finalizePublication();
        prepared.afterPublish();
    }

    // ---- The world.

    private ContentFurnitureInstance committed(ContentFurnitureRuntime furniture) {
        return furniture.at(new BlockPosition(world.getUID(), AX, AY, AZ)).filter(record ->
            record.status() == ContentFurnitureInstance.Status.COMMITTED && furniture.usable(record.instanceId())).orElse(null);
    }

    /** A player north of the cabinet, within reach of its front barrier and of every seat. */
    private PlayerMock player(String name) {
        PlayerMock player = new PlayerMock(server, name);
        server.addPlayer(player);
        player.teleport(new Location(world, AX + 0.5, AY, AZ - 2.5, 0, 0));
        return player;
    }

    private void click(Player player, Block barrier) {
        call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), barrier, BlockFace.NORTH,
            EquipmentSlot.HAND));
    }

    @SuppressWarnings("deprecation")
    private EntityDamageByEntityEvent attack(Player player, Entity target) {
        return call(new EntityDamageByEntityEvent(player, target, EntityDamageEvent.DamageCause.ENTITY_ATTACK, 1));
    }

    private <E extends Event> E call(E event) {
        server.getPluginManager().callEvent(event);
        return event;
    }

    /** Enough ticks for a journal result, a view's marker and a seat's mount to come back and run. */
    private static void settle(ClosureContext context) {
        for (int tick = 0; tick < 4; tick++) context.tick();
    }

    private long tagged() { return world.getEntities().stream().filter(entity -> ContentFurnitureRuntime.tagOf(entity) != null).count(); }

    private int entities(Class<? extends Entity> type) { return world.getEntitiesByClass(type).size(); }

    private int barriers() {
        int found = 0;
        for (int x = AX - 1; x <= AX + 2; x++) for (int y = AY; y <= AY + 3; y++) for (int z = AZ - 1; z <= AZ + 2; z++)
            if (world.getBlockAt(x, y, z).getType() == Material.BARRIER) found++;
        return found;
    }

    /** The ticks the furniture lane worked in, oldest first. */
    private static List<ContentBlockBudget.TickReport> furnitureTicks(ContentBlockRuntime blocks) {
        return blocks.budget().reports().stream().filter(tick -> tick.lane(ContentBlockBudget.Kind.FURNITURE).units() > 0).toList();
    }

    private static String plain(Component component) {
        return component == null ? "" : PlainTextComponentSerializer.plainText().serialize(component);
    }

    private static <T> T field(Object owner, String name, Class<T> type) throws ReflectiveOperationException {
        Field field = owner.getClass().getDeclaredField(name);
        field.setAccessible(true);
        return type.cast(field.get(owner));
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

    // ---- The kernel's side, with the Engine link down and every registration counted.

    /** What Content holds of the kernel at a moment: live registrations of each kind, and live server-thread timers. */
    record Counts(int listeners, int capabilities, int watches, int commands, int frames, int materializers, int timers) {}

    private final class ClosureContext implements ModuleContext {
        final File dataFolder;
        final Map<Capability<?>, Object> provided = new HashMap<>();
        final Map<String, Consumer<JsonObject>> frames = new HashMap<>();
        final TickedMain main = new TickedMain();
        RuntimeMaterializer materializer;
        int listeners;
        int watches;
        int commands;
        int materializers;
        int sendAttempts;

        ClosureContext(Path dataFolder) {
            this.dataFolder = dataFolder.toFile();
            assertTrue(this.dataFolder.isDirectory() || this.dataFolder.mkdirs());
        }

        Counts counts() {
            return new Counts(listeners, provided.size(), watches, commands, frames.size(), materializers, main.live());
        }

        <T> T contract(Capability<T> capability) {
            T found = capability.type().cast(provided.get(capability));
            assertNotNull(found, capability.toString());
            return found;
        }

        void tick() {
            server.getScheduler().performOneTick();
            main.advance();
        }

        /** Counts a registration once, however often it is closed. */
        private Registration counted(Runnable closed) {
            boolean[] open = {true};
            return () -> {
                if (!open[0]) return;
                open[0] = false;
                closed.run();
            };
        }

        @Override public String moduleId() { return "content"; }
        @Override public Logger logger() { return Logger.getLogger("content-furniture-closure-test"); }
        @Override public File dataFolder() { return dataFolder; }
        @Override public ConfigurationSection config() { return new YamlConfiguration(); }
        @Override public MainThread mainThread() { return main; }
        @Override public AsyncExecutor async() { return Runnable::run; }
        @Override public ListenerRegistry listeners() {
            return listener -> {
                server.getPluginManager().registerEvents(listener, plugin);
                listeners++;
                return counted(() -> {
                    HandlerList.unregisterAll(listener);
                    listeners--;
                });
            };
        }
        @Override public CommandRegistry commands() {
            return new CommandRegistry() {
                @Override public Registration contribute(LiteralArgumentBuilder<CommandSourceStack> node) {
                    commands++;
                    return counted(() -> commands--);
                }
                @Override public boolean availableImmediately() { return true; }
            };
        }
        @Override public CapabilityRegistry capabilities() {
            return new CapabilityRegistry() {
                @Override public <T> Registration provide(Capability<T> capability, T implementation) {
                    provided.put(capability, implementation);
                    return counted(() -> provided.remove(capability));
                }
                @Override public <T> Optional<T> find(Capability<T> capability) { return Optional.empty(); }
                @Override public <T> Registration watch(Capability<T> capability, Consumer<T> available, Runnable unavailable) {
                    watches++;
                    return counted(() -> watches--);
                }
                @Override public Set<String> availableIds() { return Set.of(); }
            };
        }
        @Override public RuntimeMaterializerRegistry runtimeMaterializers() {
            return candidate -> {
                materializer = candidate;
                materializers++;
                return counted(() -> materializers--);
            };
        }
        @Override public FrameRegistry frames() {
            return (type, handler) -> {
                frames.put(type, handler);
                return counted(() -> frames.remove(type));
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

    /** The server thread: work handed to it on it runs at once; later and repeating work waits for its tick, oldest first. */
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

        /** Timers still due to run: pending one-shots and every repeating timer nobody cancelled. */
        int live() { return (int) timers.stream().filter(timer -> !timer.cancelled).count(); }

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
}
