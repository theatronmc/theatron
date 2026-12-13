package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.ContentInteractionPreflight;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Kind;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Occurrence;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Origin;
import com.apeyron.theatron.api.content.FurnitureStorageContract;
import com.apeyron.theatron.api.content.FurnitureStorageContract.Opened;
import com.apeyron.theatron.api.content.ItemContainerContract;
import com.apeyron.theatron.api.content.ItemContainerContract.Side;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.module.content.ContentFurnitureStorage.End;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.Bukkit;
import org.bukkit.ExplosionResult;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.entity.ArmorStand;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Item;
import org.bukkit.entity.ItemDisplay;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.block.BlockExplodeEvent;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.entity.EntityDamageEvent;
import org.bukkit.event.entity.EntityExplodeEvent;
import org.bukkit.event.inventory.ClickType;
import org.bukkit.event.inventory.InventoryAction;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.inventory.InventoryCloseEvent;
import org.bukkit.event.inventory.InventoryDragEvent;
import org.bukkit.event.inventory.InventoryMoveItemEvent;
import org.bukkit.event.inventory.InventoryType;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerInteractEntityEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.world.EntitiesLoadEvent;
import org.bukkit.event.world.EntitiesUnloadEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.Inventory;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.meta.ItemMeta;
import org.bukkit.persistence.PersistentDataType;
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

import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.logging.Logger;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Furniture storage on actual world cells and Content's one container store: a view that opens only once its dirty marker is on
 * disk, one viewer, the view revision transfers present, a full container, one click opening the storage and (standing) a seat on
 * furniture with seats and storage, a failed write kept in memory and reported, a marker surviving a crash quarantining the container, a non-empty
 * container refusing its furniture's removal (players and explosions), an open container drained before its empty furniture goes,
 * a shrunk profile never cutting contents, and every way a session ends saving what it holds. Disk and later ticks are queues the
 * test drives, so no future is joined before the tick that completes it ran.
 */
@DisabledIf("com.apeyron.theatron.module.content.MockBukkitGaps#itemSerialization")
final class ContentFurnitureStorageTest {
    private static final String KEY = ContentFurnitureProfileContractTest.KEY;
    private static final String BENCH_KEY = "theatron:bench";
    private static final String CHAIR_KEY = "theatron:chair";
    private static final String ANCHOR = "{\"x\":0,\"y\":0,\"z\":0}";
    private static final String HITBOX = ContentFurnitureProfileContractTest.HITBOX;
    private static final String SEAT = "{\"x\":0,\"y\":0.5,\"z\":0,\"facing\":0}";
    /** Block-sized: its anchor a barrier around one hitbox, as a real client clicks it. */
    private static final String BOX = ContentFurnitureProfileContractTest.profile("cardinal", "[" + ANCHOR + "]", "[" + ANCHOR + "]",
        "[" + HITBOX + "]");
    /** A seat and one row of storage under it. */
    private static final String BENCH = with(with(BOX, "seats", "[" + SEAT + "]"), "storage", "{\"rows\":1}");
    private static final String CHAIR = with(BOX, "seats", "[" + SEAT + "]");
    private static final NamespacedKey BACKPACK_ID = new NamespacedKey("theatron", "backpack_id");
    private static final Logger LOGGER = Logger.getLogger("content-furniture-storage-test");

    @TempDir Path root;
    private ServerMock server;
    private WorldMock world;
    private int harnesses;

    @BeforeEach void startServer() {
        server = MockBukkit.mock();
        world = server.addSimpleWorld("storage");
        world.loadChunk(0, 0);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    // ---- Opening, one viewer, revisions, a full container.

    @Test
    void aClickOpensTheViewOnlyOnceItsMarkerIsOnDiskAndAFullContainerKeepsEverySlotThroughItsClose() throws Exception {
        try (Harness h = new Harness(plan(chest(6)), root)) {
            floor();
            ContentFurnitureInstance chest = placed(h, 2, 2, KEY);
            UUID id = chest.instanceId();
            PlayerMock ann = visitor(2, 2);

            useBarrier(ann, barrier(chest));
            assertEquals(ann.getUniqueId(), h.furniture.storage().viewer(id).orElseThrow(), "reserved at admission");
            assertEquals(0, h.furniture.storage().open(), "no view before the marker is on disk");
            assertTrue(h.sessions.revision(ann.getUniqueId()).isEmpty(), "nothing can move into a reservation");
            assertFalse(Files.exists(marker(h, id)));
            h.settle();
            assertTrue(Files.exists(marker(h, id)), "the dirty marker reached disk before the view opened");
            Inventory view = view(ann, 54);
            assertEquals(1, h.furniture.storage().open());

            // One viewer: another player's click is told and opens nothing.
            PlayerMock bea = visitor(2, 2);
            useBarrier(bea, barrier(chest));
            assertEquals(ann.getUniqueId(), h.furniture.storage().viewer(id).orElseThrow());
            assertTrue(plain(bea.nextActionBar()).contains("Someone else"));
            assertEquals(AbilityOutcome.DENIED, now(request(h, bea, chest)).outcome());

            // Full: every one of the 54 slots holds a stack; a transfer presents the view revision, and a stale one changes nothing.
            for (int slot = 0; slot < 54; slot++) view.setItem(slot, new ItemStack(Material.COBBLESTONE, 1 + slot % 60));
            call(new InventoryClickEvent(ann.getOpenInventory(), InventoryType.SlotType.CONTAINER, 0, ClickType.LEFT,
                InventoryAction.PICKUP_ALL));
            long revision = h.sessions.revision(ann.getUniqueId()).getAsLong();
            ann.getInventory().setItem(9, new ItemStack(Material.COBBLESTONE, 1));
            assertEquals(ItemContainerContract.Result.STALE, h.sessions.move(move(ann, Side.PLAYER, 9, Side.CONTAINER, 0, 1, revision - 1)));
            assertEquals(1, view.getItem(0).getAmount());
            assertEquals(ItemContainerContract.Result.APPLIED, h.sessions.move(move(ann, Side.PLAYER, 9, Side.CONTAINER, 0, 1, revision)));
            assertEquals(2, view.getItem(0).getAmount());

            // No backpack goes in, by a click or a drag; automation never reaches the view.
            ann.setItemOnCursor(backpack());
            InventoryClickEvent nested = call(new InventoryClickEvent(ann.getOpenInventory(), InventoryType.SlotType.CONTAINER, 1,
                ClickType.LEFT, InventoryAction.SWAP_WITH_CURSOR));
            assertTrue(nested.isCancelled(), "a backpack cannot be kept in furniture storage");
            ann.setItemOnCursor(null);
            InventoryDragEvent drag = call(new InventoryDragEvent(ann.getOpenInventory(), null, backpack(), false,
                Map.of(3, backpack())));
            assertTrue(drag.isCancelled());
            Inventory hopper = Bukkit.createInventory(null, InventoryType.HOPPER);
            assertTrue(call(new InventoryMoveItemEvent(view, new ItemStack(Material.COBBLESTONE), hopper, true)).isCancelled());
            assertTrue(call(new InventoryMoveItemEvent(hopper, new ItemStack(Material.COBBLESTONE), view, false)).isCancelled());

            // Closed: saved at a new revision, the marker removed once that write is on disk, the contents kept exactly.
            call(new InventoryCloseEvent(ann.getOpenInventory()));
            assertEquals(End.CLOSED, h.lastEnd.get(ann.getUniqueId()));
            assertEquals(ContentBackpackStateStore.Condition.HOLDS, h.store.condition(id));
            h.settle();
            assertFalse(Files.exists(marker(h, id)), "released once the closing write landed");
            assertTrue(Files.exists(record(h, id)));
            h.tick();
            Opened again = drive(h, request(h, ann, chest));
            assertEquals(AbilityOutcome.APPLIED, again.outcome(), again.detail());
            assertEquals(54, again.slots().getAsInt());
            assertEquals(54, again.accepts().getAsInt());
            Inventory reopened = view(ann, 54);
            for (int slot = 0; slot < 54; slot++) {
                assertEquals(slot == 0 ? 2 : 1 + slot % 60, reopened.getItem(slot).getAmount(), "slot " + slot);
            }
        }
    }

    @Test
    void anExtensionsRequestIsAdmittedThroughTheInteractionPathAndCompletesOnlyWhenTheViewOpens() throws Exception {
        try (Harness h = new Harness(plans(chest(2)), root)) {
            floor();
            ContentFurnitureInstance chest = placed(h, 2, 2, KEY);
            ContentFurnitureInstance chair = placed(h, 6, 2, CHAIR_KEY);
            List<Occurrence> interacted = new ArrayList<>();
            h.furniture.events().subscribe(Kind.INTERACTED, new RuntimeResourceReference("theatron:item", KEY), interacted::add);
            List<PlayerInteractEntityEvent> asked = new ArrayList<>();
            AtomicBoolean deny = new AtomicBoolean();
            server.getPluginManager().registerEvents(new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void on(PlayerInteractEntityEvent event) {
                    asked.add(event);
                    if (deny.get()) event.setCancelled(true);
                }
            }, h.owner);
            PlayerMock ann = visitor(2, 2);

            CompletableFuture<Opened> opened = future(request(h, ann, chest));
            assertFalse(opened.isDone(), "the request completes when the view opens, not when it is queued");
            assertEquals(1, asked.size(), "protection asked once, through a real preflight");
            assertInstanceOf(ContentInteractionPreflight.class, asked.get(0));
            assertEquals(Origin.REQUEST, interacted.get(0).interaction().orElseThrow().origin());
            h.settle();
            Opened result = opened.join();
            assertEquals(AbilityOutcome.APPLIED, result.outcome(), result.detail());
            assertEquals(chest.instanceId(), result.furniture().orElseThrow().instanceId());
            assertEquals(interacted.get(0).interaction().orElseThrow().interactionId(), result.interactionId().orElseThrow());
            assertEquals(18, result.slots().getAsInt());
            assertEquals(18, view(ann, 18).getSize());

            // At most once: asked again, the same view through the same interaction, nothing raised again.
            Opened same = now(request(h, ann, chest));
            assertEquals(result.interactionId(), same.interactionId());
            assertEquals(1, asked.size());
            call(new InventoryCloseEvent(ann.getOpenInventory()));
            h.settle();

            // Refusals admit nothing and open nothing.
            h.tick();
            PlayerMock bea = visitor(6, 2);
            Opened seatsOnly = now(request(h, bea, chair));
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, seatsOnly.outcome());
            assertTrue(seatsOnly.detail().contains("no storage"), seatsOnly.detail());
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, now(h.furniture.storage().open(new FurnitureStorageContract.Request(
                bea.getUniqueId(), chest.instanceId(), new RuntimeResourceReference("theatron:item", "theatron:other")))).outcome());
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, now(h.furniture.storage().open(new FurnitureStorageContract.Request(
                bea.getUniqueId(), UUID.randomUUID(), new RuntimeResourceReference("theatron:item", KEY)))).outcome());
            assertEquals(AbilityOutcome.STALE, now(h.furniture.storage().open(new FurnitureStorageContract.Request(
                UUID.randomUUID(), chest.instanceId(), new RuntimeResourceReference("theatron:item", KEY)))).outcome());
            PlayerMock cid = visitor(2, 2);
            deny.set(true);
            Opened protectedChest = now(request(h, cid, chest));
            assertEquals(AbilityOutcome.DENIED, protectedChest.outcome());
            assertTrue(protectedChest.detail().contains("protection"), protectedChest.detail());
            assertTrue(h.furniture.storage().viewer(chest.instanceId()).isEmpty());
            deny.set(false);
            PlayerMock far = server.addPlayer();
            far.teleport(new Location(world, 2.5, 64, 12.5));
            assertEquals(AbilityOutcome.DENIED, now(request(h, far, chest)).outcome(), "out of reach");
        }
    }

    // ---- Seats and storage on one click.

    @Test
    void oneClickDoesEverythingAStandingClickOnSeatedStorageOpensItAndSitsAndASneakingOneOnlyOpensIt() throws Exception {
        try (Harness h = new Harness(plans(chest(1)), root)) {
            floor();
            ContentFurnitureInstance bench = placed(h, 2, 2, BENCH_KEY);
            ContentFurnitureInstance chest = placed(h, 6, 2, KEY);
            ContentFurnitureInstance chair = placed(h, 10, 2, CHAIR_KEY);
            PlayerMock ann = visitor(2, 2);

            // Standing: the storage, then the seat, as the reference does on one click.
            useBarrier(ann, barrier(bench));
            assertEquals(ann.getUniqueId(), h.furniture.storage().viewer(bench.instanceId()).orElseThrow(), "the storage reserved");
            assertEquals(ann.getUniqueId(), h.furniture.seats().holder(bench.instanceId(), 0).orElseThrow(), "and the seat");
            h.settle();
            assertEquals(9, view(ann, 9).getSize());
            h.tick();
            assertTrue(h.furniture.seats().seated(ann.getUniqueId()));

            // Both taken: another standing click is told so for each, storage first, and gets neither.
            PlayerMock gus = visitor(2, 2);
            useBarrier(gus, barrier(bench));
            assertTrue(plain(gus.nextActionBar()).contains("Someone else"));
            assertTrue(plain(gus.nextActionBar()).contains("Every seat"));
            h.tick();
            assertFalse(gus.isInsideVehicle());
            call(new InventoryCloseEvent(ann.getOpenInventory()));
            h.settle();

            // Sneaking with empty hands: the same barrier opens the storage and asks for no seat.
            PlayerMock bea = visitor(2, 2);
            bea.setSneaking(true);
            useBarrier(bea, barrier(bench));
            h.settle();
            assertEquals(bea.getUniqueId(), h.furniture.storage().viewer(bench.instanceId()).orElseThrow());
            assertEquals(9, view(bea, 9).getSize());
            h.tick();
            assertFalse(bea.isInsideVehicle());
            assertEquals(1, h.furniture.seats().held(), "Ann's seat only");

            // Sneaking with an item on the barrier places against it (the secondary use): no storage, no seat.
            h.tick();
            PlayerMock cid = visitor(2, 2);
            cid.setSneaking(true);
            cid.getInventory().setItemInMainHand(new ItemStack(Material.STONE, 4));
            useBarrier(cid, barrier(bench));
            h.settle();
            assertEquals(bea.getUniqueId(), h.furniture.storage().viewer(bench.instanceId()).orElseThrow());
            // Sneaking with an item on a hitbox is a use: the storage, which Bea holds, so Dan is told.
            PlayerMock dan = visitor(2, 2);
            dan.setSneaking(true);
            dan.getInventory().setItemInMainHand(new ItemStack(Material.STONE, 4));
            call(new PlayerInteractEntityEvent(dan, world.getEntity(bench.entities().get(1)), EquipmentSlot.HAND));
            assertTrue(plain(dan.nextActionBar()).contains("Someone else"));
            assertFalse(dan.isInsideVehicle());

            // Storage without seats: any click opens it, standing or sneaking.
            PlayerMock eve = visitor(6, 2);
            useBarrier(eve, barrier(chest));
            h.settle();
            assertEquals(eve.getUniqueId(), h.furniture.storage().viewer(chest.instanceId()).orElseThrow());
            call(new InventoryCloseEvent(eve.getOpenInventory()));
            h.settle();
            h.tick();
            eve.setSneaking(true);
            useBarrier(eve, barrier(chest));
            h.settle();
            assertEquals(eve.getUniqueId(), h.furniture.storage().viewer(chest.instanceId()).orElseThrow());
            // Seats without storage: sneaking asks for nothing at all; standing sits.
            PlayerMock fay = visitor(10, 2);
            fay.setSneaking(true);
            useBarrier(fay, barrier(chair));
            h.tick();
            assertFalse(fay.isInsideVehicle());
            assertTrue(h.furniture.storage().viewer(chair.instanceId()).isEmpty());
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, now(request(h, fay, chair)).outcome());
            fay.setSneaking(false);
            useBarrier(fay, barrier(chair));
            h.tick();
            assertTrue(h.furniture.seats().seated(fay.getUniqueId()));
            // The rule is one static decision on the state the click leaves: without states, standing asks for both.
            ContentFurnitureProfile benchProfile = h.furniture.profileOf(bench);
            assertEquals(Set.of(ContentFurnitureStates.Use.STORAGE, ContentFurnitureStates.Use.SEAT),
                ContentFurnitureStates.uses(benchProfile, bench, false));
            assertEquals(Set.of(ContentFurnitureStates.Use.STORAGE), ContentFurnitureStates.uses(benchProfile, bench, true));
        }
    }

    // ---- A failed write, a crash.

    @Test
    void aFailedWriteKeepsTheContentsInMemoryReportsFailingAndHoldsTheFurnitureUntilAWriteLands() throws Exception {
        try (Harness h = new Harness(plan(chest(1)), root)) {
            floor();
            ContentFurnitureInstance chest = placed(h, 2, 2, KEY);
            UUID id = chest.instanceId();
            PlayerMock ann = visitor(2, 2);
            open(h, ann, chest).setItem(4, new ItemStack(Material.DIAMOND, 7));
            AtomicBoolean fail = new AtomicBoolean(true);
            h.store.beforeWrite(container -> {
                if (container.equals(id) && fail.get()) throw new IllegalStateException("disk full");
            });

            call(new InventoryCloseEvent(ann.getOpenInventory()));
            h.settle();
            assertEquals(ContentBackpackStateStore.Condition.FAILING, h.store.condition(id), "three attempts spent");
            assertTrue(h.store.health().failing().containsKey(id), "and the operator sees it");
            assertTrue(Files.exists(marker(h, id)), "the marker stays while the write has not landed");
            assertTrue(ContentFurnitureStatusCommand.render(h.furniture.report()).stream()
                .anyMatch(line -> line.label().equals("Storage kept back") && line.value().equals("1")));

            // Nothing opens it and nothing removes its furniture while its contents exist only in memory.
            h.tick();
            useBarrier(ann, barrier(chest));
            assertTrue(plain(ann.nextActionBar()).contains("not saving"));
            assertTrue(h.furniture.storage().viewer(id).isEmpty());
            h.tick();
            assertEquals(AbilityOutcome.FAILED, now(request(h, ann, chest)).outcome());
            attack(visitor(2, 2), hitbox(chest));
            h.tick();
            assertTrue(h.furniture.usable(id), "the removal was refused");
            assertEquals(ContentFurnitureRuntime.BLOCKING, barrier(chest).getType());
            assertTrue(world.getEntitiesByClass(Item.class).isEmpty());

            // The disk comes back: the next ask schedules one more attempt, it lands, and the contents are exactly as kept.
            fail.set(false);
            h.tick();
            useBarrier(ann, barrier(chest));
            h.settle();
            assertEquals(ContentBackpackStateStore.Condition.HOLDS, h.store.condition(id));
            assertFalse(Files.exists(marker(h, id)));
            h.tick();
            assertEquals(7, open(h, ann, chest).getItem(4).getAmount());
        }
    }

    @Test
    void aMarkerSurvivingACrashQuarantinesTheContainerWhichThenKeepsItsFurniture() throws Exception {
        Path directory = root.resolve("crash");
        ContentFurnitureInstance fresh;
        ContentFurnitureInstance used;
        ContentFurnitureInstance closed;
        try (Harness first = new Harness(plan(chest(1)), directory)) {
            floor();
            fresh = placed(first, 2, 2, KEY);
            used = placed(first, 6, 2, KEY);
            closed = placed(first, 10, 2, KEY);
            // Saved once, closed, then open again with more when the process dies.
            PlayerMock ann = visitor(6, 2);
            open(first, ann, used).setItem(0, new ItemStack(Material.DIAMOND, 3));
            call(new InventoryCloseEvent(ann.getOpenInventory()));
            first.tick();
            open(first, ann, used).setItem(1, new ItemStack(Material.EMERALD, 5));
            // Never saved: open at the crash with what was put in.
            open(first, visitor(2, 2), fresh).setItem(0, new ItemStack(Material.GOLD_INGOT, 2));
            // Closed cleanly before the crash: trusted.
            PlayerMock cid = visitor(10, 2);
            open(first, cid, closed).setItem(0, new ItemStack(Material.IRON_INGOT, 4));
            call(new InventoryCloseEvent(cid.getOpenInventory()));
            first.crash();
        }
        try (Harness second = new Harness(plan(chest(1)), directory)) {
            for (ContentFurnitureInstance chest : List.of(fresh, used, closed)) settleUsable(second, chest);
            assertEquals(ContentBackpackStateStore.Condition.QUARANTINED, second.store.condition(fresh.instanceId()));
            assertEquals(ContentBackpackStateStore.Condition.QUARANTINED, second.store.condition(used.instanceId()));
            assertEquals(ContentBackpackStateStore.Condition.HOLDS, second.store.condition(closed.instanceId()));
            List<String> evidence;
            try (Stream<Path> files = Files.list(directory.resolve("backpacks").resolve("quarantine"))) {
                evidence = files.map(path -> path.getFileName().toString()).toList();
            }
            assertTrue(evidence.contains(fresh.instanceId() + ".yml.unclean-marker"), evidence.toString());
            assertTrue(evidence.contains(used.instanceId() + ".yml.unclean-marker"), evidence.toString());
            assertTrue(evidence.contains(used.instanceId() + ".yml.unclean-record"), "its last durable contents kept as evidence");

            // Quarantined: a click is told, a request refused, a removal refused; nothing drops.
            PlayerMock dan = visitor(6, 2);
            useBarrier(dan, barrier(used));
            assertTrue(plain(dan.nextActionBar()).contains("quarantined"));
            second.tick();
            Opened refused = now(request(second, dan, used));
            assertEquals(AbilityOutcome.DENIED, refused.outcome());
            assertTrue(refused.detail().contains("quarantined"), refused.detail());
            attack(dan, hitbox(used));
            second.tick();
            assertTrue(plain(dan.nextActionBar()).contains("quarantined"));
            assertTrue(second.furniture.usable(used.instanceId()));
            assertTrue(world.getEntitiesByClass(Item.class).isEmpty());
            assertEquals(2, second.furniture.report().storageKept().size());
            // The one closed cleanly opens with what it held.
            second.tick();
            assertEquals(4, open(second, visitor(10, 2), closed).getItem(0).getAmount());
        }
    }

    // ---- Removal.

    @Test
    void aContainerHoldingAnythingRefusesItsFurnituresRemovalByAPlayerAndNoExplosionReachesIt() throws Exception {
        try (Harness h = new Harness(plan(chest(1)), root)) {
            floor();
            ContentFurnitureInstance chest = placed(h, 2, 2, KEY);
            UUID id = chest.instanceId();
            PlayerMock ann = visitor(2, 2);
            open(h, ann, chest).setItem(0, new ItemStack(Material.DIAMOND, 2));
            call(new InventoryCloseEvent(ann.getOpenInventory()));
            h.settle();

            // A player: an attack on its hitbox, a left click on its barrier. Refused and told; nothing changes, nothing drops.
            PlayerMock remover = visitor(2, 2);
            attack(remover, hitbox(chest));
            h.tick();
            assertTrue(plain(remover.nextActionBar()).contains("Empty this furniture's storage"));
            leftClick(remover, barrier(chest));
            h.tick();
            assertTrue(plain(remover.nextActionBar()).contains("Empty this furniture's storage"));
            assertTrue(h.furniture.usable(id));
            assertEquals(ContentFurnitureRuntime.Resolution.DENIED, h.lastResolution.get(id));
            assertEquals(ContentFurnitureRuntime.BLOCKING, barrier(chest).getType());
            for (UUID entity : chest.entities()) assertNotNull(world.getEntity(entity));
            assertTrue(world.getEntitiesByClass(Item.class).isEmpty(), "never dropped as a shortcut");

            // Explosions: the barrier leaves every blast list, and an explosion's hit on the hitbox is no damage and no removal.
            Block stone = block(at(3, 64, 2));
            stone.setType(Material.STONE);
            ArmorStand tnt = world.spawn(new Location(world, 3.5, 64, 3.5), ArmorStand.class);
            assertEquals(List.of(stone), call(new EntityExplodeEvent(tnt, barrier(chest).getLocation(),
                new ArrayList<>(List.of(barrier(chest), stone)), 4, ExplosionResult.DESTROY)).blockList());
            assertEquals(List.of(stone), call(new BlockExplodeEvent(stone, stone.getState(),
                new ArrayList<>(List.of(stone, barrier(chest))), 4, ExplosionResult.DESTROY)).blockList());
            assertTrue(explosionHit(tnt, hitbox(chest)).isCancelled());
            h.tick();
            h.tick();
            assertTrue(h.furniture.usable(id));
            assertEquals(ContentBackpackStateStore.Condition.HOLDS, h.store.condition(id), "its contents untouched");

            // Emptied, the same removal goes: one drop set (the furniture's own Item), nothing of the container.
            h.tick();
            open(h, ann, chest).clear();
            call(new InventoryCloseEvent(ann.getOpenInventory()));
            h.settle();
            attack(remover, hitbox(chest));
            h.tick();
            assertTrue(h.furniture.at(chest.anchor()).isEmpty(), "removed");
            List<Item> drops = world.getEntitiesByClass(Item.class).stream().filter(Entity::isValid).toList();
            assertEquals(1, drops.size());
            assertEquals(KEY, h.active.itemKey(drops.get(0).getItemStack()));
            h.settle();
            assertFalse(Files.exists(record(h, id)), "its empty container's record went with it");
        }
    }

    @Test
    void anOpenContainerIsClosedAndDrainedDurablyBeforeItsEmptyFurnitureGoesAndOneStillHoldingRefuses() throws Exception {
        try (Harness h = new Harness(plan(chest(1)), root)) {
            floor();
            ContentFurnitureInstance chest = placed(h, 2, 2, KEY);
            ContentFurnitureInstance other = placed(h, 6, 2, KEY);
            UUID id = chest.instanceId();
            // Bea took everything out but still has the view open when Ann breaks the chest.
            PlayerMock bea = visitor(2, 2);
            Inventory view = open(h, bea, chest);
            view.setItem(0, new ItemStack(Material.DIAMOND, 1));
            call(new InventoryCloseEvent(bea.getOpenInventory()));
            h.settle();
            h.tick();
            open(h, bea, chest).clear();
            PlayerMock ann = visitor(2, 2);

            h.holdDisk = true;
            attack(ann, hitbox(chest));
            h.tick();
            assertEquals(End.DRAINED, h.lastEnd.get(bea.getUniqueId()), "closed and saved first");
            assertTrue(h.furniture.storage().viewer(id).isEmpty());
            assertEquals(ContentBackpackStateStore.Condition.SAVING, h.store.condition(id));
            // While the closing write waits for disk the furniture stays, and its container opens for no one.
            for (int tick = 0; tick < 3; tick++) h.tick();
            assertTrue(h.furniture.usable(id), "not removed before the drain is durable");
            assertTrue(h.furniture.removalPending(id));
            PlayerMock cid = visitor(2, 2);
            useBarrier(cid, barrier(chest));
            assertTrue(plain(cid.nextActionBar()).contains("being removed"));
            assertEquals(AbilityOutcome.DENIED, now(request(h, cid, chest)).outcome());

            // The write and the marker's release land: the next unit removes it, one drop set, the empty record discarded.
            h.holdDisk = false;
            h.settle();
            assertEquals(ContentBackpackStateStore.Condition.EMPTY, h.store.condition(id));
            for (int tick = 0; tick < 3 && h.furniture.at(chest.anchor()).isPresent(); tick++) h.tick();
            assertTrue(h.furniture.at(chest.anchor()).isEmpty());
            assertEquals(1, world.getEntitiesByClass(Item.class).stream().filter(Entity::isValid).count());
            h.settle();
            assertFalse(Files.exists(record(h, id)));

            // A view still holding something when drained: saved, and then the removal is refused on what it holds.
            PlayerMock dan = visitor(6, 2);
            h.tick();
            open(h, dan, other).setItem(3, new ItemStack(Material.EMERALD, 1));
            attack(ann, hitbox(other));
            for (int tick = 0; tick < 3; tick++) h.tick();
            assertEquals(End.DRAINED, h.lastEnd.get(dan.getUniqueId()));
            assertTrue(h.furniture.usable(other.instanceId()));
            assertEquals(ContentBackpackStateStore.Condition.HOLDS, h.store.condition(other.instanceId()));
            assertEquals(ContentFurnitureRuntime.Resolution.DENIED, h.lastResolution.get(other.instanceId()));
            assertEquals(1, world.getEntitiesByClass(Item.class).stream().filter(Entity::isValid).count(), "no second drop");
        }
    }

    // ---- Capacity changes.

    @Test
    void aShrunkProfileNeverCutsContentsItsExtraRowsOnlyGiveItemsBackAndADroppedStorageIsStillEmptied() throws Exception {
        try (Harness h = new Harness(plan(chest(3)), root)) {
            floor();
            ContentFurnitureInstance chest = placed(h, 2, 2, KEY);
            UUID id = chest.instanceId();
            PlayerMock ann = visitor(2, 2);
            Inventory view = open(h, ann, chest);
            view.setItem(0, new ItemStack(Material.STONE, 10));
            view.setItem(20, new ItemStack(Material.DIAMOND, 5));
            view.setItem(26, new ItemStack(Material.EMERALD, 1));
            // Republished with one row while the view is open: the session closes, saved, as a replaced plan's do.
            h.active.activate(plan(chest(1)));
            h.furniture.afterPublication();
            assertEquals(End.RETIRED, h.lastEnd.get(ann.getUniqueId()));
            h.settle();
            assertEquals(27, h.store.load(id).contents().length, "nothing cut off the record");
            assertEquals(5, h.store.load(id).contents()[20].getAmount());

            h.tick();
            Opened shrunk = drive(h, request(h, ann, chest));
            assertEquals(27, shrunk.slots().getAsInt(), "the smallest view that shows everything held");
            assertEquals(9, shrunk.accepts().getAsInt(), "and only the profile's row takes items in");
            view = view(ann, 27);
            ann.getInventory().setItem(0, new ItemStack(Material.DIRT, 3));
            ann.setItemOnCursor(new ItemStack(Material.DIRT, 1));
            assertTrue(click(ann, 20, ClickType.LEFT, InventoryAction.PLACE_ALL).isCancelled(), "nothing goes where no capacity is");
            assertFalse(click(ann, 3, ClickType.LEFT, InventoryAction.PLACE_ALL).isCancelled(), "inside the capacity it does");
            ann.setItemOnCursor(null);
            assertFalse(click(ann, 20, ClickType.LEFT, InventoryAction.PICKUP_ALL).isCancelled(), "taking out is allowed");
            assertFalse(click(ann, 20, ClickType.SHIFT_LEFT, InventoryAction.MOVE_TO_OTHER_INVENTORY).isCancelled());
            assertTrue(click(ann, 27 + 5, ClickType.SHIFT_LEFT, InventoryAction.MOVE_TO_OTHER_INVENTORY).isCancelled(),
                "a shift-click from the player's side could merge into the extra rows");
            assertTrue(call(new InventoryClickEvent(ann.getOpenInventory(), InventoryType.SlotType.CONTAINER, 20, ClickType.NUMBER_KEY,
                InventoryAction.HOTBAR_SWAP, 0)).isCancelled(), "a hotbar swap would put its stack there");
            assertFalse(call(new InventoryClickEvent(ann.getOpenInventory(), InventoryType.SlotType.CONTAINER, 20, ClickType.NUMBER_KEY,
                InventoryAction.HOTBAR_SWAP, 1)).isCancelled(), "an empty hotbar slot only takes it out");
            assertTrue(call(new InventoryDragEvent(ann.getOpenInventory(), null, new ItemStack(Material.DIRT, 2), false,
                Map.of(4, new ItemStack(Material.DIRT), 20, new ItemStack(Material.DIRT)))).isCancelled());
            assertFalse(call(new InventoryDragEvent(ann.getOpenInventory(), null, new ItemStack(Material.DIRT, 2), false,
                Map.of(4, new ItemStack(Material.DIRT), 5, new ItemStack(Material.DIRT)))).isCancelled());
            long revision = h.sessions.revision(ann.getUniqueId()).getAsLong();
            assertEquals(ItemContainerContract.Result.SLOT_UNAVAILABLE,
                h.sessions.move(move(ann, Side.PLAYER, 0, Side.CONTAINER, 15, 1, revision)), "an Extension's transfer too");
            assertEquals(ItemContainerContract.Result.APPLIED, h.sessions.move(move(ann, Side.CONTAINER, 20, Side.PLAYER, 8, 5, revision)));
            // Emptied beyond the row, the next view is the profile's one row.
            view.setItem(26, null);
            call(new InventoryCloseEvent(ann.getOpenInventory()));
            h.settle();
            h.tick();
            assertEquals(9, drive(h, request(h, ann, chest)).slots().getAsInt());
            view(ann, 9).setItem(2, new ItemStack(Material.GOLD_INGOT, 1));
            call(new InventoryCloseEvent(ann.getOpenInventory()));
            h.settle();

            // Storage dropped from the profile: what is kept still opens, give-back only, and once empty there is nothing to open.
            h.active.activate(plan(BOX));
            h.furniture.afterPublication();
            h.tick();
            useBarrier(ann, barrier(chest));
            h.settle();
            Inventory kept = view(ann, 9);
            assertEquals(0, h.sessions.of(ann.getUniqueId()).accepts());
            ann.setItemOnCursor(new ItemStack(Material.DIRT, 1));
            assertTrue(click(ann, 0, ClickType.LEFT, InventoryAction.PLACE_ALL).isCancelled());
            ann.setItemOnCursor(null);
            kept.clear();
            call(new InventoryCloseEvent(ann.getOpenInventory()));
            h.settle();
            h.tick();
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, now(request(h, ann, chest)).outcome());
        }
    }

    // ---- Every way a session ends, restarts.

    @Test
    void everyWayASessionEndsSavesItAndUnloadRetirementAndStoppingDrainIt() throws Exception {
        try (Harness h = new Harness(plan(chest(1)), root)) {
            floor();
            ContentFurnitureInstance chest = placed(h, 2, 2, KEY);
            UUID id = chest.instanceId();
            WorldMock elsewhere = server.addSimpleWorld("elsewhere");
            ContentPlan republished = plan(chest(1));
            Map<End, java.util.function.Consumer<PlayerMock>> ways = new java.util.LinkedHashMap<>();
            ways.put(End.LOGGED_OUT, PlayerMock::disconnect);
            ways.put(End.DIED, player -> player.setHealth(0));
            ways.put(End.CHANGED_WORLD, player -> call(new PlayerChangedWorldEvent(player, elsewhere)));
            ways.put(End.UNLOADED, player -> call(new EntitiesUnloadEvent(world.getChunkAt(0, 0),
                List.of(world.getChunkAt(0, 0).getEntities()))));
            ways.put(End.RETIRED, player -> {
                h.active.activate(republished);
                h.furniture.afterPublication();
            });
            int count = 0;
            for (var way : ways.entrySet()) {
                call(new EntitiesLoadEvent(world.getChunkAt(0, 0), List.of(world.getChunkAt(0, 0).getEntities())));
                settleUsable(h, chest);
                h.tick();
                PlayerMock player = visitor(2, 2);
                open(h, player, chest).setItem(count, new ItemStack(Material.DIAMOND, 1));
                way.getValue().accept(player);
                if (way.getKey() == End.UNLOADED) {
                    // Observed at MONITOR: the view closes, saved, from the next tick, never inside the unload's event.
                    assertEquals(player.getUniqueId(), h.furniture.storage().viewer(id).orElseThrow());
                    h.tick();
                }
                assertEquals(way.getKey(), h.lastEnd.get(player.getUniqueId()), way.getKey().name());
                assertTrue(h.furniture.storage().viewer(id).isEmpty(), way.getKey().name());
                h.settle();
                count++;
                long diamonds = Stream.of(h.store.load(id).contents()).filter(item -> item != null && item.getType() == Material.DIAMOND)
                    .count();
                assertEquals(count, diamonds, "saved at " + way.getKey());
                assertFalse(Files.exists(marker(h, id)), way.getKey().name());
            }

            // Stopping: a view closes saved; a reservation still waiting for its marker is cancelled.
            call(new EntitiesLoadEvent(world.getChunkAt(0, 0), List.of(world.getChunkAt(0, 0).getEntities())));
            settleUsable(h, chest);
            ContentFurnitureInstance other = placed(h, 6, 2, KEY);
            h.tick();
            PlayerMock eve = visitor(2, 2);
            open(h, eve, chest).setItem(8, new ItemStack(Material.EMERALD, 1));
            h.holdDisk = true;
            CompletableFuture<Opened> waiting = future(request(h, visitor(6, 2), other));
            h.furniture.close();
            assertEquals(AbilityOutcome.CANCELLED, waiting.join().outcome());
            assertEquals(End.STOPPED, h.lastEnd.get(eve.getUniqueId()));
            assertEquals(Material.EMERALD, h.store.load(id).contents()[8].getType());
            assertEquals(AbilityOutcome.CANCELLED, now(request(h, visitor(2, 2), chest)).outcome());
        }
    }

    // ---- Storage-open models (ADR-0142): the lid follows the view.

    @Test
    void theLidOpensWithTheViewAndClosesHoweverTheViewEnds() throws Exception {
        try (Harness h = new Harness(plan(chest(1)), root)) {
            floor();
            ContentFurnitureInstance chest = placed(h, 2, 2, KEY);
            UUID id = chest.instanceId();
            assertFalse(lidOpen(chest), "placed closed");
            PlayerMock ann = visitor(2, 2);
            open(h, ann, chest);
            assertTrue(lidOpen(chest), "open while a player has the storage open");
            // One viewer holds a furniture container: a second is refused, and the lid stays open for the first.
            PlayerMock bea = visitor(2, 2);
            assertEquals(AbilityOutcome.DENIED, now(request(h, bea, chest)).outcome());
            assertTrue(lidOpen(chest));
            call(new InventoryCloseEvent(ann.getOpenInventory()));
            assertFalse(lidOpen(chest), "closed with the last view");
            assertTrue(h.furniture.storage().viewer(id).isEmpty());
            h.settle();

            WorldMock elsewhere = server.addSimpleWorld("lid-elsewhere");
            ContentPlan republished = plan(chest(1));
            Map<End, java.util.function.Consumer<PlayerMock>> ways = new java.util.LinkedHashMap<>();
            ways.put(End.LOGGED_OUT, PlayerMock::disconnect);
            ways.put(End.DIED, player -> player.setHealth(0));
            ways.put(End.CHANGED_WORLD, player -> call(new PlayerChangedWorldEvent(player, elsewhere)));
            // A teleport within the world: Paper closes the view with its own close event.
            ways.put(End.CLOSED, player -> call(new InventoryCloseEvent(player.getOpenInventory(), InventoryCloseEvent.Reason.TELEPORT)));
            ways.put(End.RETIRED, player -> {
                h.active.activate(republished);
                h.furniture.afterPublication();
            });
            for (var way : ways.entrySet()) {
                h.tick();
                PlayerMock player = visitor(2, 2);
                open(h, player, chest);
                assertTrue(lidOpen(chest), way.getKey().name());
                way.getValue().accept(player);
                assertEquals(way.getKey(), h.lastEnd.get(player.getUniqueId()), way.getKey().name());
                assertFalse(lidOpen(chest), "closed after " + way.getKey());
                h.settle();
            }

            // Broken while open: the view is drained first, closing the lid, then the furniture goes; nothing is left behind.
            h.tick();
            PlayerMock cid = visitor(2, 2);
            open(h, cid, chest);
            assertTrue(lidOpen(chest));
            Entity display = world.getEntity(chest.entities().get(0));
            attack(ann.isOnline() ? ann : visitor(2, 2), hitbox(chest));
            for (int tick = 0; tick < 6 && h.furniture.at(chest.anchor()).isPresent(); tick++) h.tick();
            assertEquals(End.DRAINED, h.lastEnd.get(cid.getUniqueId()));
            assertTrue(h.furniture.at(chest.anchor()).isEmpty(), "removed");
            assertFalse(display.isValid(), "its display went with it");
            assertFalse(h.furniture.storage().viewing(id));
            assertEquals(0, h.furniture.storage().open() + h.furniture.storage().reserved());
        }
    }

    @Test
    void aDisplaySavedOpenResumesClosedAndStoppingClosesAnOpenLid() throws Exception {
        Path directory = root.resolve("lid-restart");
        ContentFurnitureInstance chest;
        ContentFurnitureInstance crashed;
        try (Harness first = new Harness(plan(chest(1)), directory)) {
            floor();
            chest = placed(first, 2, 2, KEY);
            crashed = placed(first, 6, 2, KEY);
            open(first, visitor(2, 2), chest);
            assertTrue(lidOpen(chest));
            first.stop();
            assertFalse(lidOpen(chest), "Content's disable closes the view, and the lid with it");
            // As if the server died with this one open: the entity was saved showing the open model.
            ItemDisplay display = (ItemDisplay) world.getEntity(crashed.entities().get(0));
            display.setItemStack(first.items.furnitureDisplay(display.getItemStack(), true));
            assertTrue(lidOpen(crashed));
        }
        try (Harness second = new Harness(plan(chest(1)), directory)) {
            settleUsable(second, crashed);
            settleUsable(second, chest);
            assertFalse(lidOpen(crashed), "no view survives a restart: resumed closed");
            assertFalse(lidOpen(chest));
        }
    }

    private boolean lidOpen(ContentFurnitureInstance instance) {
        return StatefulContentFixture.showsStorageOpen(((ItemDisplay) world.getEntity(instance.entities().get(0))).getItemStack());
    }

    @Test
    void aGracefulRestartKeepsEmptyAndFullContainersWithTheSameFurniture() throws Exception {
        Path directory = root.resolve("restart");
        ContentFurnitureInstance full;
        ContentFurnitureInstance empty;
        ContentFurnitureInstance open;
        try (Harness first = new Harness(plan(chest(2)), directory)) {
            floor();
            full = placed(first, 2, 2, KEY);
            empty = placed(first, 6, 2, KEY);
            open = placed(first, 10, 2, KEY);
            PlayerMock ann = visitor(2, 2);
            Inventory view = open(first, ann, full);
            for (int slot = 0; slot < 18; slot++) view.setItem(slot, new ItemStack(Material.OAK_LOG, 64));
            call(new InventoryCloseEvent(ann.getOpenInventory()));
            PlayerMock bea = visitor(6, 2);
            open(first, bea, empty);
            call(new InventoryCloseEvent(bea.getOpenInventory()));
            // Still open when the server stops: Content's disable closes and saves it before the store drains.
            open(first, visitor(10, 2), open).setItem(17, new ItemStack(Material.NETHERITE_INGOT, 1));
            first.stop();
            assertTrue(first.drained, "the container store drained cleanly");
        }
        try (Harness second = new Harness(plan(chest(2)), directory)) {
            for (ContentFurnitureInstance chest : List.of(full, empty, open)) {
                settleUsable(second, chest);
                assertEquals(chest.entities(), second.furniture.instance(chest.instanceId()).orElseThrow().entities());
            }
            assertEquals(ContentBackpackStateStore.Condition.HOLDS, second.store.condition(full.instanceId()));
            assertEquals(ContentBackpackStateStore.Condition.EMPTY, second.store.condition(empty.instanceId()));
            assertEquals(ContentBackpackStateStore.Condition.HOLDS, second.store.condition(open.instanceId()), "graceful: not quarantined");
            Inventory kept = open(second, visitor(2, 2), full);
            for (int slot = 0; slot < 18; slot++) assertEquals(64, kept.getItem(slot).getAmount());
            Inventory none = open(second, visitor(6, 2), empty);
            assertTrue(Stream.of(none.getContents()).allMatch(item -> item == null || item.getType().isAir()));
            assertEquals(Material.NETHERITE_INGOT, open(second, visitor(10, 2), open).getItem(17).getType());
        }
    }

    // ---- The listener.

    @Test
    void theStorageListenerDecidesOnlyADenyAtHighestAndObservesSettledChangesAtMonitor() {
        Map<String, EventPriority> expected = new HashMap<>();
        expected.put("onClick", EventPriority.HIGHEST);
        expected.put("onDrag", EventPriority.HIGHEST);
        expected.put("onClickSettled", EventPriority.MONITOR);
        expected.put("onDragSettled", EventPriority.MONITOR);
        expected.put("onClose", EventPriority.HIGHEST);
        expected.put("onQuit", EventPriority.HIGHEST);
        expected.put("onWorldChange", EventPriority.HIGHEST);
        expected.put("onDeath", EventPriority.LOWEST);
        expected.put("onHopperMove", EventPriority.HIGHEST);
        Map<String, EventPriority> found = new HashMap<>();
        for (Method method : BukkitContentFurnitureStorageListener.class.getDeclaredMethods()) {
            EventHandler handler = method.getAnnotation(EventHandler.class);
            if (handler == null) continue;
            found.put(method.getName(), handler.priority());
            // MockBukkit never honours ignoreCancelled, so the handlers check it themselves as well; asserted here.
            boolean settled = method.getName().endsWith("Settled") || method.getName().equals("onHopperMove");
            assertEquals(settled, handler.ignoreCancelled(), method.getName());
        }
        assertEquals(expected, found);
    }

    // ---- Fixtures.

    private static String with(String profile, String field, String value) {
        return profile.substring(0, profile.length() - 1) + ",\"" + field + "\":" + value + "}";
    }

    private static String chest(int rows) { return with(BOX, "storage", "{\"rows\":" + rows + "}"); }

    private static ContentPlan plan(String config) throws Exception {
        return ContentRuntimeFixture.parse(ContentFurnitureProfileContractTest.furnitureItem(config));
    }

    /** The chest under {@link #KEY}, a bench (a seat and one row) and a chair (a seat, no storage), in one plan. */
    private static ContentPlan plans(String chest) throws Exception {
        return ContentRuntimeFixture.parse(List.of(
            ContentRuntimeFixture.resource(ContentFurnitureProfileContractTest.furnitureItem(chest)),
            ContentRuntimeFixture.resource(ContentFurnitureProfileContractTest.furnitureItem(BENCH_KEY, BENCH)),
            ContentRuntimeFixture.resource(ContentFurnitureProfileContractTest.furnitureItem(CHAIR_KEY, CHAIR))));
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

    /** Opened through the contract, driven until the view is on screen; the view. */
    private Inventory open(Harness h, PlayerMock player, ContentFurnitureInstance instance) {
        Opened opened = drive(h, request(h, player, instance));
        assertEquals(AbilityOutcome.APPLIED, opened.outcome(), opened.detail());
        return view(player, opened.slots().getAsInt());
    }

    private static Inventory view(PlayerMock player, int size) {
        Inventory top = player.getOpenInventory().getTopInventory();
        assertEquals(size, top.getSize(), "the furniture's view is on screen");
        return top;
    }

    private EffectOperation<Opened> request(Harness h, Player player, ContentFurnitureInstance instance) {
        return h.furniture.storage().open(new FurnitureStorageContract.Request(player.getUniqueId(), instance.instanceId(),
            new RuntimeResourceReference("theatron:item", instance.itemKey())));
    }

    private static CompletableFuture<Opened> future(EffectOperation<Opened> operation) {
        return operation.getCompletion().toCompletableFuture();
    }

    private static Opened now(EffectOperation<Opened> operation) {
        CompletableFuture<Opened> future = future(operation);
        assertTrue(future.isDone(), "answered inside the call");
        return future.join();
    }

    private static Opened drive(Harness h, EffectOperation<Opened> operation) {
        CompletableFuture<Opened> future = future(operation);
        for (int tick = 0; tick < 4 && !future.isDone(); tick++) h.tick();
        assertTrue(future.isDone(), "the view opened within a few ticks");
        return future.join();
    }

    private static ItemContainerContract.Request move(Player player, Side fromSide, int from, Side toSide, int to, int amount,
                                                      long revision) {
        return new ItemContainerContract.Request(player.getUniqueId(), new ItemContainerContract.ContainerSlot(fromSide, from),
            new ItemContainerContract.ContainerSlot(toSide, to), amount, revision);
    }

    private InventoryClickEvent click(PlayerMock player, int raw, ClickType click, InventoryAction action) {
        InventoryType.SlotType type = raw < player.getOpenInventory().getTopInventory().getSize()
            ? InventoryType.SlotType.CONTAINER : InventoryType.SlotType.QUICKBAR;
        return call(new InventoryClickEvent(player.getOpenInventory(), type, raw, click, action));
    }

    /** A stack carrying a backpack's container identity. */
    private static ItemStack backpack() {
        ItemStack stack = new ItemStack(Material.PAPER);
        ItemMeta meta = stack.getItemMeta();
        meta.getPersistentDataContainer().set(BACKPACK_ID, PersistentDataType.STRING, UUID.randomUUID().toString());
        stack.setItemMeta(meta);
        return stack;
    }

    private static Path marker(Harness h, UUID id) { return h.directory.resolve("backpacks").resolve("dirty").resolve(id + ".yml"); }

    private static Path record(Harness h, UUID id) { return h.directory.resolve("backpacks").resolve("records").resolve(id + ".yml"); }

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

    private PlayerInteractEvent leftClick(Player player, Block clicked) {
        return call(new PlayerInteractEvent(player, Action.LEFT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), clicked,
            BlockFace.UP, EquipmentSlot.HAND));
    }

    @SuppressWarnings("deprecation")
    private EntityDamageByEntityEvent attack(Player player, Entity target) {
        return call(new EntityDamageByEntityEvent(player, target, EntityDamageEvent.DamageCause.ENTITY_ATTACK, 1));
    }

    @SuppressWarnings("deprecation")
    private EntityDamageByEntityEvent explosionHit(Entity source, Entity target) {
        return call(new EntityDamageByEntityEvent(source, target, EntityDamageEvent.DamageCause.ENTITY_EXPLOSION, 8));
    }

    private <E extends Event> E call(E event) {
        server.getPluginManager().callEvent(event);
        return event;
    }

    private BlockPosition at(int x, int y, int z) { return new BlockPosition(world.getUID(), x, y, z); }

    private Block block(BlockPosition position) { return world.getBlockAt(position.x(), position.y(), position.z()); }

    /** Both runtimes, Content's container store and every furniture listener; journals and the store on queues the test drives. */
    private final class Harness implements AutoCloseable {
        final Plugin owner = MockBukkit.createMockPlugin("TheatronFurnitureStorage" + (++harnesses));
        final Path directory;
        final QueuedExecutor io = new QueuedExecutor();
        /** The container store's disk work, held while {@link #holdDisk}. */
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
        final Map<UUID, End> lastEnd = new HashMap<>();
        final Map<UUID, ContentFurnitureRuntime.Resolution> lastResolution = new HashMap<>();
        boolean holdDisk;
        boolean drained;
        private boolean stopped;

        Harness(ContentPlan plan, Path directory) {
            this.directory = directory;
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
            furniture.onResolved((instance, resolution) -> lastResolution.put(instance.instanceId(), resolution));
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

        void settle() {
            while (!io.tasks.isEmpty() || !main.tasks.isEmpty() || !holdDisk && !disk.tasks.isEmpty()) {
                io.runAll();
                if (!holdDisk) disk.runAll();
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
            drained = store.drainForShutdown(Duration.ZERO).clean();
            disk.runAll();
            server.getScheduler().cancelTasks(owner);
        }

        /** The process dies: nothing of Content's runs again, nothing of it is closed, and the store's queued disk work is lost. */
        void crash() {
            if (stopped) return;
            stopped = true;
            settle();
            listeners.forEach(HandlerList::unregisterAll);
            server.getScheduler().cancelTasks(owner);
            journal.retire();
            blockJournal.retire();
            io.runAll();
            disk.tasks.clear();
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
