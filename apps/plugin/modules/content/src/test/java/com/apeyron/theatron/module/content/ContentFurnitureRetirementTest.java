package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.FurnitureEventsContract;
import com.apeyron.theatron.api.content.FurnitureInteractionContract;
import com.apeyron.theatron.api.content.FurnitureSeatContract;
import com.apeyron.theatron.api.content.FurnitureStorageContract;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.entity.EntityDamageEvent;
import org.bukkit.event.inventory.InventoryCloseEvent;
import org.bukkit.event.player.PlayerInteractEntityEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.inventory.EquipmentSlot;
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

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * A furniture definition leaving the deployment. Under the plan a landed publication decided, an instance whose Item is gone or
 * no longer furniture is retired, derived and never recorded: that publication puts its sitter down and closes its open
 * container, saved; its record, entities, barrier, container and state stay as they were, guarded and inert (no placement,
 * interaction, seat, storage or removal), reported in health and the status view. A plan no publication decided only makes it
 * wait; a restart finds it as it was left; publishing its Item as furniture again resumes it in the state it kept. Version 1
 * display furniture is refused before any plan is built, and its entities left in a world are nobody's.
 */
final class ContentFurnitureRetirementTest {
    private static final String BENCH_KEY = "theatron:bench";
    private static final String BOX_KEY = "theatron:box";
    private static final String ANCHOR = "{\"x\":0,\"y\":0,\"z\":0}";
    private static final String SEAT = "{\"x\":0,\"y\":0.5,\"z\":0,\"facing\":0}";
    /** Block-sized: its anchor a barrier around one hitbox, as a real client clicks it. */
    private static final String BOX = ContentFurnitureProfileContractTest.profile("cardinal", "[" + ANCHOR + "]", "[" + ANCHOR + "]",
        "[" + ContentFurnitureProfileContractTest.HITBOX + "]");
    /** A seat, one row of storage, and two states a sneaking click moves between: new (the initial one) and worn. */
    private static final String BENCH = with(with(with(with(with(BOX, "seats", "[" + SEAT + "]"), "storage", "{\"rows\":1}"),
        "states", "[" + state("bench:new") + "," + state("bench:worn") + "]"), "initialState", "\"bench:new\""),
        "transitions", "[" + transition("bench:new", "bench:worn") + "," + transition("bench:worn", "bench:new") + "]");
    private static final Logger LOGGER = Logger.getLogger("content-furniture-retirement-test");

    @TempDir Path root;
    private ServerMock server;
    private WorldMock world;
    private int harnesses;

    @BeforeEach void startServer() {
        server = MockBukkit.mock();
        world = server.addSimpleWorld("retirement");
        world.loadChunk(0, 0);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    @DisabledIf("com.apeyron.theatron.module.content.MockBukkitGaps#itemSerialization")
    void aPublicationRetiringTheItemPutsItsSitterDownClosesItsContainerSavedAndKeepsEverythingElseAsItWas() throws Exception {
        try (Harness h = new Harness(plan(BENCH_KEY, BENCH, BOX_KEY, BOX), root)) {
            h.landed();
            floor();
            ContentFurnitureInstance bench = placed(h, 2, 2, BENCH_KEY);
            ContentFurnitureInstance box = placed(h, 6, 2, BOX_KEY);
            UUID id = bench.instanceId();
            ItemStack spare = h.stack(BENCH_KEY, 1);
            List<FurnitureEventsContract.Occurrence> occurrences = new ArrayList<>();
            for (FurnitureEventsContract.Kind kind : FurnitureEventsContract.Kind.values())
                h.furniture.events().subscribe(kind, ref(BENCH_KEY), occurrences::add);

            // A state other than the initial one, a seated player and an open container holding something: one standing click.
            PlayerMock ann = visitor(2, 2);
            useBarrier(ann, barrier(bench));
            h.settle();
            assertEquals(Optional.of("bench:worn"), state(h, bench));
            h.tick();
            assertTrue(h.furniture.seats().seated(ann.getUniqueId()));
            assertEquals(ann.getUniqueId(), h.furniture.storage().viewer(id).orElseThrow());
            ann.getOpenInventory().getTopInventory().setItem(0, new ItemStack(Material.APPLE, 3));
            occurrences.clear();

            // A publication without the bench's Item lands: its sitter is put down and its container closed, saved.
            h.publish(plan(BOX_KEY, BOX));
            assertFalse(ann.isInsideVehicle());
            assertEquals(ContentFurnitureSeats.Release.RETIRED, h.lastRelease.get(ann.getUniqueId()));
            assertEquals(ContentFurnitureStorage.End.RETIRED, h.lastEnd.get(ann.getUniqueId()));
            assertTrue(h.furniture.storage().viewer(id).isEmpty());
            h.settle();
            assertEquals(ContentBackpackStateStore.Condition.HOLDS, h.store.condition(id), "saved, its marker released");

            // Everything else as it was: the record in its state (never an initial one), the entities, the barrier, the journal.
            ContentFurnitureInstance kept = h.furniture.instance(id).orElseThrow();
            assertEquals(ContentFurnitureInstance.Status.COMMITTED, kept.status());
            assertEquals(Optional.of("bench:worn"), kept.state());
            assertEquals(1, kept.stateRevision());
            assertEquals("bench:worn", onDisk(h, bench));
            assertEquals(bench.entities(), kept.entities());
            for (UUID entity : kept.entities()) assertTrue(world.getEntity(entity) != null && world.getEntity(entity).isValid());
            assertEquals(Material.BARRIER, barrier(bench).getType());
            assertTrue(h.furniture.guards(barrier(bench)), "its barrier stays guarded against every force");

            // Reported, with why.
            assertEquals(1, h.furniture.health().retired());
            ContentFurnitureRuntime.Report report = h.furniture.report();
            assertEquals(Map.of(ContentFurnitureRuntime.describe(bench.anchor()),
                "its Item is no longer in the active plan (" + BENCH_KEY + ")"), report.retired());
            assertEquals(0, report.waiting());
            List<ContentFurnitureStatusCommand.Line> lines = ContentFurnitureStatusCommand.render(report);
            assertTrue(lines.contains(new ContentFurnitureStatusCommand.Line("Retired", "1")), lines.toString());
            assertTrue(lines.contains(new ContentFurnitureStatusCommand.Line("Retirement policy",
                ContentFurnitureStatusCommand.RETIREMENT_POLICY)));

            // Inert: no read, and no interaction, seat or storage by request or by click, standing or sneaking.
            assertTrue(h.furniture.events().byInstance(id).isEmpty());
            h.tick();
            PlayerMock dan = visitor(2, 2);
            dan.setGameMode(GameMode.SURVIVAL);
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, now(admit(h, dan, bench)).outcome());
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, now(seat(h, dan, bench)).outcome());
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, now(storage(h, dan, bench)).outcome());
            useBarrier(dan, barrier(bench));
            h.tick();
            dan.setSneaking(true);
            useBarrier(dan, barrier(bench));
            h.settle();
            h.tick();
            assertFalse(dan.isInsideVehicle());
            assertTrue(h.furniture.storage().viewer(id).isEmpty());
            assertEquals(kept, h.furniture.instance(id).orElseThrow(), "no click changed it");

            // Not removable: a left click on its barrier and an attack on its hitbox are refused, told why, and drop nothing.
            dan.setSneaking(false);
            leftClick(dan, barrier(bench));
            assertTrue(plain(dan.nextActionBar()).contains("no longer published"));
            EntityDamageByEntityEvent attack = call(new EntityDamageByEntityEvent(dan, hitbox(bench),
                EntityDamageEvent.DamageCause.ENTITY_ATTACK, 1));
            assertTrue(attack.isCancelled(), "an owned entity never takes damage");
            for (int tick = 0; tick < 3; tick++) h.tick();
            assertEquals(kept, h.furniture.instance(id).orElseThrow());
            assertEquals(Material.BARRIER, barrier(bench).getType());
            assertTrue(world.getEntitiesByClass(org.bukkit.entity.Item.class).isEmpty());
            assertTrue(occurrences.isEmpty(), occurrences.toString());

            // No new placement of it, while another Item's furniture carries on.
            PlayerMock builder = visitor(10, 2);
            builder.getInventory().setItemInMainHand(spare);
            assertEquals(ContentFurnitureRuntime.Placement.NOT_FURNITURE, h.furniture.place(builder, EquipmentSlot.HAND, spare,
                block(at(10, 63, 2)), BlockFace.UP));
            assertEquals(AbilityOutcome.APPLIED, now(admit(h, dan, box)).outcome());

            // The Item back without its furniture profile: still retired, for that reason.
            h.publish(ContentRuntimeFixture.parse(List.of(
                ContentRuntimeFixture.resource(ContentFurnitureProfileContractTest.item(BENCH_KEY, "[]")),
                ContentRuntimeFixture.resource(ContentFurnitureProfileContractTest.furnitureItem(BOX_KEY, BOX)))));
            assertEquals(List.of("its Item no longer carries a furniture profile (" + BENCH_KEY + ")"),
                List.copyOf(h.furniture.report().retired().values()));

            // Published as furniture again: resumed in the state it kept, its container as saved, its seat offered.
            h.publish(plan(BENCH_KEY, BENCH, BOX_KEY, BOX));
            assertEquals(0, h.furniture.health().retired());
            assertTrue(h.furniture.report().retired().isEmpty());
            assertEquals(Optional.of("bench:worn"), state(h, bench));
            assertEquals(1, h.furniture.events().byInstance(id).orElseThrow().stateRevision());
            h.tick();
            PlayerMock eve = visitor(2, 2);
            FurnitureStorageContract.Opened again = drive(h, storage(h, eve, bench));
            assertEquals(AbilityOutcome.APPLIED, again.outcome(), again.detail());
            ItemStack apples = eve.getOpenInventory().getTopInventory().getItem(0);
            assertEquals(Material.APPLE, apples.getType());
            assertEquals(3, apples.getAmount());
            call(new InventoryCloseEvent(eve.getOpenInventory()));
            h.settle();
            h.tick();
            useBarrier(ann, barrier(bench));
            h.tick();
            assertTrue(h.furniture.seats().seated(ann.getUniqueId()), "its seat is offered again");
        }
    }

    @Test
    @DisabledIf("com.apeyron.theatron.module.content.MockBukkitGaps#itemSerialization")
    void onlyALandedPublicationRetiresAndARestartFindsARetiredInstanceAsItWasLeft() throws Exception {
        Path directory = root.resolve("restart");
        ContentFurnitureInstance bench;
        try (Harness first = new Harness(plan(BENCH_KEY, BENCH), directory)) {
            first.landed();
            floor();
            bench = placed(first, 2, 2, BENCH_KEY);
            // One standing click: worn, its storage opened (three apples kept in it) and its seat taken.
            PlayerMock ann = visitor(2, 2);
            useBarrier(ann, barrier(bench));
            first.settle();
            first.tick();
            assertTrue(first.furniture.seats().seated(ann.getUniqueId()));
            assertEquals(Optional.of("bench:worn"), state(first, bench));
            ann.getOpenInventory().getTopInventory().setItem(0, new ItemStack(Material.APPLE, 3));
            call(new InventoryCloseEvent(ann.getOpenInventory()));
            first.settle();

            // A candidate visible before its publication landed decides nothing: the bench only waits, its sitter stays.
            first.active.activate(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH));
            assertFalse(first.blocks.decided());
            assertEquals(0, first.furniture.health().retired());
            assertEquals(1, first.furniture.report().waiting());
            assertTrue(first.furniture.seats().seated(ann.getUniqueId()));
            // A compensation restores the last-good plan, which decides again: nothing is retired.
            first.active.activate(plan(BENCH_KEY, BENCH));
            first.blocks.restored();
            assertTrue(first.blocks.decided());
            assertEquals(0, first.furniture.health().retired());
            assertEquals(0, first.furniture.report().waiting());
            // The retiring publication lands, then the server stops.
            first.publish(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH));
            assertFalse(ann.isInsideVehicle());
            assertEquals(1, first.furniture.health().retired());
            first.stop();
        }
        UUID id = bench.instanceId();
        // Restarted under Content's empty start plan, which decides nothing: the bench loads, matches the world and waits.
        try (Harness second = new Harness(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH), directory)) {
            settleUsable(second, bench);
            ContentFurnitureInstance loaded = second.furniture.instance(id).orElseThrow();
            assertEquals(Optional.of("bench:worn"), loaded.state());
            assertEquals(1, loaded.stateRevision());
            assertEquals(bench.entities(), loaded.entities(), "the same entities: nothing respawned, nothing deleted");
            assertEquals(0, second.furniture.health().retired());
            assertTrue(ContentFurnitureStatusCommand.render(second.furniture.report()).contains(
                new ContentFurnitureStatusCommand.Line("Waiting for a landed publication", "1")));
            PlayerMock dan = visitor(2, 2);
            dan.setGameMode(GameMode.SURVIVAL);
            leftClick(dan, barrier(bench));
            assertTrue(plain(dan.nextActionBar()).contains("waiting"));

            // The deployment lands without the bench's Item: retired, with its container and state as they were left.
            second.publish(plan(BOX_KEY, BOX));
            assertEquals(1, second.furniture.health().retired());
            assertEquals(0, second.furniture.report().waiting());
            assertEquals(ContentBackpackStateStore.Condition.HOLDS, second.store.condition(id));
            assertEquals("bench:worn", onDisk(second, bench));
            assertEquals(Material.BARRIER, barrier(bench).getType());
            second.tick();
            leftClick(dan, barrier(bench));
            assertTrue(plain(dan.nextActionBar()).contains("no longer published"));
            second.settle();
            assertTrue(second.furniture.instance(id).isPresent());

            // Its Item returns as furniture: resumed in the state it kept, with what its container held.
            second.publish(plan(BENCH_KEY, BENCH, BOX_KEY, BOX));
            assertEquals(0, second.furniture.health().retired());
            assertEquals(Optional.of("bench:worn"), state(second, bench));
            second.tick();
            PlayerMock eve = visitor(2, 2);
            assertEquals(AbilityOutcome.APPLIED, drive(second, storage(second, eve, bench)).outcome());
            assertEquals(3, eve.getOpenInventory().getTopInventory().getItem(0).getAmount());
        }
    }

    @Test
    void versionOneDisplayFurnitureIsRefusedBeforeAnyPlanAndItsEntitiesLeftInAWorldAreNobodys() throws Exception {
        InvalidRuntimeResourceException refused = assertThrows(InvalidRuntimeResourceException.class, () -> ContentRuntimeFixture.parse(
            ContentFurnitureProfileContractTest.item(BENCH_KEY, "[{\"id\":\"theatron:furniture\",\"version\":1,\"config\":{}}]")));
        assertTrue(refused.getMessage().contains("capability version is retired: theatron:furniture v1"), refused.getMessage());

        try (Harness h = new Harness(plan(BENCH_KEY, BENCH), root)) {
            h.landed();
            floor();
            BukkitLegacyPlaceableRemover remover = new BukkitLegacyPlaceableRemover(h.active, h.items);
            h.listeners.add(remover);
            server.getPluginManager().registerEvents(remover, h.owner);
            List<Entity> legacy = LegacyDisplayFixture.stage(new Location(world, 4.5, 64, 4.5), h.stack(BENCH_KEY, 1),
                LegacyDisplayFixture.FURNITURE_KEY, BENCH_KEY);
            PlayerMock ann = visitor(4, 4);
            ann.setGameMode(GameMode.SURVIVAL);
            for (Entity part : legacy) {
                EntityDamageByEntityEvent punch = call(new EntityDamageByEntityEvent(ann, part, EntityDamageEvent.DamageCause.ENTITY_ATTACK, 1));
                assertFalse(punch.isCancelled(), "nothing of Content's decides it");
                assertFalse(call(new PlayerInteractEntityEvent(ann, part, EquipmentSlot.HAND)).isCancelled());
            }
            for (int tick = 0; tick < 3; tick++) h.tick();
            assertTrue(legacy.stream().allMatch(Entity::isValid), "left where it is");
            assertTrue(world.getEntitiesByClass(org.bukkit.entity.Item.class).isEmpty(), "nothing drops for it");
            assertEquals(0, h.furniture.health().cached(), "the furniture runtime holds no record of it");
            // Its cell stays its own: no furniture is placed over it.
            PlayerMock builder = visitor(8, 8);
            ItemStack stack = h.stack(BENCH_KEY, 1);
            builder.getInventory().setItemInMainHand(stack);
            assertEquals(ContentFurnitureRuntime.Placement.ENTITY, h.furniture.place(builder, EquipmentSlot.HAND, stack,
                block(at(4, 63, 4)), BlockFace.UP));
        }
    }

    // ---- Fixtures.

    private static String state(String key) {
        return "{\"key\":\"" + key + "\",\"interaction\":true,\"seats\":true,\"storage\":true}";
    }

    private static String transition(String from, String to) {
        return "{\"from\":\"" + from + "\",\"to\":\"" + to + "\"}";
    }

    private static String with(String profile, String field, String value) {
        return profile.substring(0, profile.length() - 1) + ",\"" + field + "\":" + value + "}";
    }

    /** Pairs of Item key and furniture profile, in one plan. */
    private static ContentPlan plan(String... pairs) throws Exception {
        List<com.apeyron.theatron.api.runtime.RuntimeResourceView> resources = new ArrayList<>();
        for (int index = 0; index < pairs.length; index += 2) {
            resources.add(ContentRuntimeFixture.resource(ContentFurnitureProfileContractTest.furnitureItem(pairs[index], pairs[index + 1])));
        }
        return ContentRuntimeFixture.parse(resources);
    }

    private static Optional<String> state(Harness h, ContentFurnitureInstance instance) {
        return h.furniture.instance(instance.instanceId()).orElseThrow().state();
    }

    /** The state the chunk's journal file holds for the instance; null when the file holds no state for it. */
    private static String onDisk(Harness h, ContentFurnitureInstance instance) throws Exception {
        Path file = h.journal.file(instance.chunk());
        if (!Files.exists(file)) return null;
        JsonObject body = JsonParser.parseString(Files.readString(file)).getAsJsonObject();
        for (JsonElement raw : body.getAsJsonArray("records")) {
            JsonObject record = raw.getAsJsonObject();
            if (record.get("instanceId").getAsString().equals(instance.instanceId().toString()))
                return record.has("state") ? record.get("state").getAsString() : null;
        }
        return null;
    }

    private void floor() {
        for (int x = 0; x <= 14; x++) for (int z = 0; z <= 14; z++) block(at(x, 63, z)).setType(Material.STONE);
    }

    private ContentFurnitureInstance placed(Harness h, int x, int z, String key) {
        PlayerMock builder = server.addPlayer();
        builder.teleport(new Location(world, 8.5, 100, 8.5, 180, 0));
        builder.getInventory().setItemInMainHand(h.stack(key, 1));
        Block support = block(at(x, 63, z));
        if (support.getType().isAir()) support.setType(Material.STONE);
        assertEquals(ContentFurnitureRuntime.Placement.RESERVED, h.furniture.place(builder, EquipmentSlot.HAND,
            builder.getInventory().getItemInMainHand(), support, BlockFace.UP), "placing at " + x + " " + z);
        h.settle();
        for (int tick = 0; tick < 5 && h.furniture.at(at(x, 64, z)).filter(record ->
            record.status() == ContentFurnitureInstance.Status.COMMITTED).isEmpty(); tick++) h.tick();
        ContentFurnitureInstance instance = h.furniture.at(at(x, 64, z)).orElseThrow();
        assertTrue(h.furniture.usable(instance.instanceId()));
        return instance;
    }

    private void settleUsable(Harness h, ContentFurnitureInstance instance) {
        for (int tick = 0; tick < 5 && !h.furniture.usable(instance.instanceId()); tick++) h.tick();
        assertTrue(h.furniture.usable(instance.instanceId()), "compared and usable");
    }

    private static RuntimeResourceReference ref(String key) { return new RuntimeResourceReference("theatron:item", key); }

    private static EffectOperation<FurnitureInteractionContract.Admitted> admit(Harness h, Player player, ContentFurnitureInstance instance) {
        return h.furniture.interactions().admit(new FurnitureInteractionContract.Request(player.getUniqueId(), instance.instanceId(),
            ref(instance.itemKey())));
    }

    private static EffectOperation<FurnitureSeatContract.Seated> seat(Harness h, Player player, ContentFurnitureInstance instance) {
        return h.furniture.seats().request(new FurnitureSeatContract.Request(player.getUniqueId(), instance.instanceId(),
            ref(instance.itemKey()), OptionalInt.empty()));
    }

    private static EffectOperation<FurnitureStorageContract.Opened> storage(Harness h, Player player, ContentFurnitureInstance instance) {
        return h.furniture.storage().open(new FurnitureStorageContract.Request(player.getUniqueId(), instance.instanceId(),
            ref(instance.itemKey())));
    }

    private static <T> T now(EffectOperation<T> operation) {
        CompletableFuture<T> future = operation.getCompletion().toCompletableFuture();
        assertTrue(future.isDone(), "answered inside the call");
        return future.join();
    }

    private static <T> T drive(Harness h, EffectOperation<T> operation) {
        CompletableFuture<T> future = operation.getCompletion().toCompletableFuture();
        for (int tick = 0; tick < 4 && !future.isDone(); tick++) h.tick();
        assertTrue(future.isDone(), "completed within a few ticks");
        return future.join();
    }

    private static String plain(Component component) {
        return component == null ? "" : PlainTextComponentSerializer.plainText().serialize(component);
    }

    private PlayerMock visitor(int x, int z) {
        PlayerMock player = server.addPlayer();
        player.teleport(new Location(world, x + 0.5, 64, z + 2.5, 180, 0));
        return player;
    }

    private Block barrier(ContentFurnitureInstance instance) { return block(instance.anchor()); }

    private Entity hitbox(ContentFurnitureInstance instance) { return world.getEntity(instance.entities().get(1)); }

    private PlayerInteractEvent useBarrier(Player player, Block barrier) {
        return call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), barrier,
            BlockFace.UP, EquipmentSlot.HAND));
    }

    private PlayerInteractEvent leftClick(Player player, Block barrier) {
        return call(new PlayerInteractEvent(player, Action.LEFT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), barrier,
            BlockFace.UP, EquipmentSlot.HAND));
    }

    private <E extends Event> E call(E event) {
        server.getPluginManager().callEvent(event);
        return event;
    }

    private BlockPosition at(int x, int y, int z) { return new BlockPosition(world.getUID(), x, y, z); }

    private Block block(BlockPosition position) { return world.getBlockAt(position.x(), position.y(), position.z()); }

    /** Both runtimes, Content's container store and every furniture listener; journals and the store on queues the test drives. */
    private final class Harness implements AutoCloseable {
        final Plugin owner = MockBukkit.createMockPlugin("TheatronFurnitureRetirement" + (++harnesses));
        final QueuedExecutor io = new QueuedExecutor();
        final QueuedExecutor disk = new QueuedExecutor();
        final QueuedMain main = new QueuedMain(owner);
        final ContentItemFactory items = StatefulContentFixture.items();
        final ActiveContentRuntime active;
        final FileContentBlockJournal blockJournal;
        final ContentBlockRuntime blocks;
        final FileContentFurnitureJournal journal;
        final FileContentBackpackStateStore store;
        final ContentContainerSessions sessions = new ContentContainerSessions();
        final ContentFurnitureRuntime furniture;
        final List<Listener> listeners = new ArrayList<>();
        final Map<UUID, ContentFurnitureStorage.End> lastEnd = new HashMap<>();
        final Map<UUID, ContentFurnitureSeats.Release> lastRelease = new HashMap<>();
        private boolean stopped;

        Harness(ContentPlan plan, Path directory) {
            active = new ActiveContentRuntime(items, plan);
            store = new FileContentBackpackStateStore(directory.resolve("backpacks"), disk, LOGGER, () -> {});
            store.start();
            disk.runAll();
            blockJournal = new FileContentBlockJournal(directory.resolve("blocks"), io, LOGGER, () -> {});
            blocks = new ContentBlockRuntime(active, blockJournal, main, LOGGER);
            // settle() never ticks, so work the 2 ms time target put off would never run; only the change ceiling should.
            blocks.budget().useClock(() -> 0L);
            journal = new FileContentFurnitureJournal(directory.resolve("furniture"), io, LOGGER, () -> {});
            furniture = new ContentFurnitureRuntime(active, items, journal, blocks, main, LOGGER, store, sessions);
            blocks.share(furniture);
            furniture.storage().onEnded(lastEnd::put);
            furniture.seats().onReleased(lastRelease::put);
            listeners.add(new BukkitContentBlockListener(blocks));
            listeners.add(new BukkitContentFurnitureListener(furniture));
            listeners.add(new BukkitContentFurnitureSeatListener(furniture.seats()));
            listeners.add(new BukkitContentFurnitureStorageListener(furniture.storage()));
            listeners.forEach(listener -> server.getPluginManager().registerEvents(listener, owner));
            blocks.start();
            settle();
            furniture.start();
            settle();
        }

        /** The active plan's publication landing, in Content's order: the block runtime decides, then furniture follows. */
        void landed() {
            blocks.afterPublication();
            furniture.afterPublication();
        }

        void publish(ContentPlan plan) {
            active.activate(plan);
            landed();
        }

        void settle() {
            while (!io.tasks.isEmpty() || !main.tasks.isEmpty() || !disk.tasks.isEmpty()) {
                io.runAll();
                disk.runAll();
                main.runAll();
            }
        }

        void tick() {
            server.getScheduler().performOneTick();
            settle();
        }

        ItemStack stack(String key, int amount) { return items.create(active.snapshot().items().get(key), amount); }

        /** Content's disable, in its order: listeners off, the runtimes closed, the journals and the container store drained. */
        void stop() {
            if (stopped) return;
            stopped = true;
            listeners.forEach(HandlerList::unregisterAll);
            furniture.close();
            blocks.close();
            journal.retire();
            blockJournal.retire();
            io.runAll();
            disk.runAll();
            assertTrue(store.drainForShutdown(Duration.ZERO).clean(), "the container store drained cleanly");
            disk.runAll();
            server.getScheduler().cancelTasks(owner);
        }

        @Override public void close() { stop(); }
    }

    private static final class QueuedExecutor implements AsyncExecutor {
        final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }

    private final class QueuedMain implements MainThread {
        final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        private final Plugin owner;

        QueuedMain(Plugin owner) { this.owner = owner; }

        @Override public void execute(Runnable task) { tasks.add(task); }
        @Override public Registration later(long delayTicks, Runnable task) {
            var scheduled = server.getScheduler().runTaskLater(owner, task, delayTicks);
            return scheduled::cancel;
        }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            var scheduled = server.getScheduler().runTaskTimer(owner, task, delayTicks, periodTicks);
            return scheduled::cancel;
        }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }
}
