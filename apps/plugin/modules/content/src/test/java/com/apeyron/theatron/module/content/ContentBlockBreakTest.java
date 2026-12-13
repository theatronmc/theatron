package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract;
import com.apeyron.theatron.module.world.WorldBlockOperationsRuntime;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import net.kyori.adventure.text.Component;
import org.bukkit.Bukkit;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.Tag;
import org.bukkit.attribute.Attribute;
import org.bukkit.attribute.AttributeInstance;
import org.bukkit.attribute.AttributeModifier;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.BlockState;
import org.bukkit.entity.Item;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockDamageAbortEvent;
import org.bukkit.event.block.BlockDamageEvent;
import org.bukkit.event.block.BlockDropItemEvent;
import org.bukkit.inventory.FurnaceRecipe;
import org.bukkit.inventory.Recipe;
import org.bukkit.event.player.PlayerDropItemEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerItemDamageEvent;
import org.bukkit.event.player.PlayerItemHeldEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerSwapHandItemsEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.plugin.Plugin;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.attribute.AttributeInstanceMock;
import org.mockbukkit.mockbukkit.entity.EntityMock;
import org.mockbukkit.mockbukkit.entity.ItemEntityMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;

import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.function.BiConsumer;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Ticket 134.03 on actual world cells: break rules, the timed dig, once-per-root accounting, the journal's pending
 * removal, and World area mining over an instance. Disk is a queue the test drives; later ticks are MockBukkit's
 * scheduler, so World's jobs and Content's completions share one clock. MockBukkit's {@code breakBlock} raises the
 * event and sets air, drops nothing natively and raises no wear: the backing's drop is judged by the event's drop
 * flag, and Paper's own wear is replayed where Paper raises it.
 */
@org.junit.jupiter.api.Timeout(120)
final class ContentBlockBreakTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final String CHISEL = "theatron:mason_chisel";
    private static final String MINING = "theatron:farming.area-mining";
    private static final Logger LOGGER = Logger.getLogger("content-block-break-test");
    /** The published shape every drop entry needs (Ticket 04): guaranteed, non-Fortune, either Silk Touch. */
    private static final String DROP_DEFAULTS = ContentBlockProfileContractTest.DROP_DEFAULTS;
    /** Stone's hardness is 1.5: the chisel doubles the speed, the rest slow it to a half, a quarter and a tenth. */
    private static final String CHISEL_RULE = "{\"tool\":{\"class\":\"theatron:chisel\"},\"hardness\":0.75,\"toolDamage\":3,\"silkTouch\":false,"
        + "\"drops\":[{\"item\":\"theatron:lightning_sword\",\"amountMin\":1,\"amountMax\":1," + DROP_DEFAULTS + "}]}";
    private static final String RULES = "[" + CHISEL_RULE + ","
        + "{\"tool\":{\"material\":\"minecraft:diamond_pickaxe\"},\"hardness\":3,\"toolDamage\":2,\"silkTouch\":false,"
        + "\"drops\":[{\"material\":\"minecraft:cobblestone\",\"amountMin\":2,\"amountMax\":2," + DROP_DEFAULTS + "}]},"
        + "{\"tool\":{\"tag\":\"minecraft:pickaxes\"},\"hardness\":6,\"toolDamage\":1,\"silkTouch\":false,"
        + "\"drops\":[{\"material\":\"minecraft:gravel\",\"amountMin\":1,\"amountMax\":1," + DROP_DEFAULTS + "}]}]";
    private static final String FALLBACK = "{\"hardness\":15,\"toolDamage\":0,\"silkTouch\":false,"
        + "\"drops\":[{\"material\":\"minecraft:ender_pearl\",\"amountMin\":20,\"amountMax\":20," + DROP_DEFAULTS + "}]}";

    @TempDir Path root;
    private ServerMock server;
    private Plugin plugin;
    private WorldMock world;
    private int players;
    private final Set<UUID> counted = new HashSet<>();

    @BeforeEach void startServer() {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("TheatronBlockBreaks");
        world = new DropWorld();
        world.setName("blocks");
        server.addWorld(world);
        world.loadChunk(0, 0);
        NamespacedKey pickaxes = NamespacedKey.minecraft("pickaxes");
        // MockBukkit 1.21.4 loads no vanilla item tags; 26.2 already has this one, with both pickaxes in it.
        if (Bukkit.getTag(Tag.REGISTRY_ITEMS, pickaxes, Material.class) == null)
            server.createMaterialTag(pickaxes, Tag.REGISTRY_ITEMS, Material.DIAMOND_PICKAXE, Material.IRON_PICKAXE);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    void theSelectedRuleDropsOnceChargesOnceAndLeavesTheJournalThroughAPendingRemoval() throws Exception {
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            Block block = place(blocks, 2, 2);
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            List<String> seen = monitor();

            assertTrue(digger.breakBlock(block));
            // Every plugin saw the backing, with its own drops and experience turned off; Paper then removed it.
            assertEquals(List.of("2,64,2 minecraft:stone drops=false exp=0 cancelled=false"), seen);
            assertEquals(Material.AIR, block.getType());
            assertEquals(ContentBlockInstance.Status.REMOVING, blocks.blocks.at(position(block)).orElseThrow().status());
            blocks.io.runAll();
            assertEquals("removing", status(blocks, block), "the pending removal is queued before the world changes");
            // Paper's own wear of the tool, raised inside the break, is replaced by the rule's.
            assertTrue(wear(digger).isCancelled());
            assertTrue(newDrops(blocks).isEmpty(), "nothing drops before the change is seen");

            blocks.tick();
            assertEquals(List.of("minecraft:cobblestone x2"), newDrops(blocks));
            assertEquals(List.of(2), digger.charged);
            assertTrue(blocks.blocks.at(position(block)).isEmpty());
            assertEquals(ContentBlockRuntime.Ownership.NONE, blocks.blocks.ownership(position(block)));
            assertFalse(Files.exists(blocks.journal.file(chunk(block))), "the chunk's last record left the journal");
            assertEquals(new ContentBlockRuntime.Health("ready", 0, 0, 0, 0), blocks.blocks.health());

            blocks.tick();
            blocks.tick();
            assertTrue(newDrops(blocks).isEmpty(), "a completed break never drops again");
            assertEquals(List.of(2), digger.charged);
            assertFalse(wear(digger).isCancelled(), "the tool's next wear is Paper's own again");
        }
    }

    @Test
    void eachToolTakesTheMostSpecificRuleThenTheFallback() throws Exception {
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            record Case(String name, ItemStack tool, double modifier, List<String> drops, List<Integer> charged) {}
            List<Case> cases = List.of(
                new Case("a class", blocks.stack(CHISEL, 1), 1.5 / 0.75 - 1, List.of("theatron:lightning_sword x1"), List.of(3)),
                new Case("a material, also in the tag", new ItemStack(Material.DIAMOND_PICKAXE), 1.5 / 3 - 1, List.of("minecraft:cobblestone x2"), List.of(2)),
                new Case("a tag", new ItemStack(Material.IRON_PICKAXE), 1.5 / 6 - 1, List.of("minecraft:gravel x1"), List.of(1)),
                // Twenty pearls split at their own stack size; a rule charging nothing charges nothing.
                new Case("the fallback", new ItemStack(Material.STICK), 1.5 / 15 - 1, List.of("minecraft:ender_pearl x16", "minecraft:ender_pearl x4"), List.of()));
            int x = 2;
            for (Case tool : cases) {
                Block block = place(blocks, x, 2);
                x += 2;
                Digger digger = digger(tool.tool());
                dig(digger, block, false);
                assertEquals(tool.modifier(), digger.digModifier(), 1e-9, tool.name());
                assertTrue(digger.breakBlock(block), tool.name());
                assertTrue(Double.isNaN(digger.digModifier()), "the break ends the dig: " + tool.name());
                assertTrue(wear(digger).isCancelled(), "a rule replaces Paper's wear: " + tool.name());
                blocks.tick();
                assertEquals(tool.drops(), newDrops(blocks), tool.name());
                assertEquals(tool.charged(), digger.charged, tool.name());
            }
        }
    }

    @Test
    void withNoMatchingRuleAndNoFallbackTheBlockKeepsItsBackingsTimeDropsNothingAndPaperWearsTheTool() throws Exception {
        try (Harness blocks = new Harness(plan("[" + CHISEL_RULE + "]", null))) {
            Block block = place(blocks, 2, 2);
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            dig(digger, block, false);
            assertTrue(Double.isNaN(digger.digModifier()), "no rule: the backing's own hardness");
            assertFalse(blocks.blocks.breaks().digging(digger.getUniqueId()));
            List<String> seen = monitor();

            assertTrue(digger.breakBlock(block));
            assertEquals(List.of("2,64,2 minecraft:stone drops=false exp=0 cancelled=false"), seen, "never the backing's own drop");
            assertFalse(wear(digger).isCancelled(), "no rule charges, so Paper's own wear stands");
            blocks.tick();
            assertTrue(newDrops(blocks).isEmpty());
            assertTrue(digger.charged.isEmpty());
            assertTrue(blocks.blocks.at(position(block)).isEmpty());
        }
    }

    @Test
    void creativeBreaksAtOnceWithNoDropsNoChargeAndNoTiming() throws Exception {
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            Block block = place(blocks, 2, 2);
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            digger.setGameMode(GameMode.CREATIVE);

            dig(digger, block, true);
            assertTrue(Double.isNaN(digger.digModifier()));
            assertTrue(digger.breakBlock(block));
            assertFalse(wear(digger).isCancelled(), "Paper charges nothing in Creative, and neither does Content");
            blocks.tick();
            assertTrue(newDrops(blocks).isEmpty());
            assertTrue(digger.charged.isEmpty());
            assertTrue(blocks.blocks.at(position(block)).isEmpty());
            assertEquals(Material.AIR, block.getType());
        }
    }

    @Test
    void aDeniedOrUnbrokenBreakLeavesBlockRecordJournalToolAndDropsUnchanged() throws Exception {
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            Block block = place(blocks, 2, 2);
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            ContentBlockInstance instance = blocks.blocks.at(position(block)).orElseThrow();
            String committed = Files.readString(blocks.journal.file(chunk(block)));

            Listener protection = new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void deny(BlockBreakEvent event) { event.setCancelled(true); }
            };
            server.getPluginManager().registerEvents(protection, plugin);
            assertFalse(digger.breakBlock(block));
            HandlerList.unregisterAll(protection);
            assertFalse(wear(digger).isCancelled());
            blocks.tick();
            assertEquals(Material.STONE, block.getType());
            assertEquals(instance, blocks.blocks.at(position(block)).orElseThrow());
            assertEquals(committed, Files.readString(blocks.journal.file(chunk(block))));
            assertTrue(newDrops(blocks).isEmpty());
            assertTrue(digger.charged.isEmpty());

            // A plugin raising the event without breaking anything: accepted, but the cell never changed, so it keeps its instance.
            BlockBreakEvent raised = new BlockBreakEvent(block, digger);
            server.getPluginManager().callEvent(raised);
            assertFalse(raised.isCancelled());
            blocks.tick();
            assertEquals(Material.STONE, block.getType());
            ContentBlockInstance restored = blocks.blocks.at(position(block)).orElseThrow();
            assertEquals(ContentBlockInstance.Status.COMMITTED, restored.status());
            assertEquals(instance.instanceId(), restored.instanceId());
            assertEquals("committed", status(blocks, block));
            assertTrue(newDrops(blocks).isEmpty());
            assertTrue(digger.charged.isEmpty());
            assertFalse(wear(digger).isCancelled(), "its wear window closed with it");

            // Nobody reopens a break Content denies: here, an Item the active plan no longer holds (retirement is Ticket 12).
            Listener reopen = new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void allow(BlockBreakEvent event) { event.setCancelled(false); }
            };
            server.getPluginManager().registerEvents(reopen, plugin);
            blocks.active.activate(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH));
            assertFalse(digger.breakBlock(block));
            HandlerList.unregisterAll(reopen);
            blocks.tick();
            assertEquals(Material.STONE, block.getType());
            assertTrue(newDrops(blocks).isEmpty());
        }
    }

    @Test
    void twoPlayersBreakingOneInstanceInOneTickDropOneSet() throws Exception {
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            Block block = place(blocks, 2, 2);
            Digger first = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            Digger second = digger(new ItemStack(Material.DIAMOND_PICKAXE));

            assertTrue(first.breakBlock(block));
            assertFalse(second.breakBlock(block), "the instance is already being removed");
            blocks.tick();

            assertEquals(List.of("minecraft:cobblestone x2"), newDrops(blocks));
            assertEquals(List.of(2), first.charged);
            assertTrue(second.charged.isEmpty());
            assertTrue(blocks.blocks.at(position(block)).isEmpty());
        }
    }

    @Test
    void aRetriedJournalWriteNeverDuplicatesDropsAndAJournalThatCannotRecordDeniesTheNextBreak() throws Exception {
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            Block first = place(blocks, 2, 2);
            Block second = place(blocks, 4, 2);
            Block third = place(blocks, 6, 2);
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            int[] refusals = {2};
            blocks.journal.beforeWrite(chunk -> { if (refusals[0]-- > 0) throw new IllegalStateException("disk busy"); });

            assertTrue(digger.breakBlock(first));
            blocks.settle();
            blocks.tick();
            blocks.tick();
            assertEquals(List.of("minecraft:cobblestone x2"), newDrops(blocks), "the write was retried, the drops were not");
            assertEquals(List.of(2), digger.charged);
            assertTrue(blocks.blocks.at(position(first)).isEmpty());
            assertEquals("ready", blocks.blocks.health().state());

            // Now every write fails: the break the world already made is still accounted once...
            blocks.journal.beforeWrite(chunk -> { throw new IllegalStateException("disk full"); });
            assertTrue(digger.breakBlock(second));
            blocks.settle();
            blocks.tick();
            assertEquals(List.of("minecraft:cobblestone x2"), newDrops(blocks));
            assertEquals(List.of(2, 2), digger.charged);
            assertEquals("failing", blocks.blocks.health().state());
            // ...and a break the journal could not record is denied, block and record kept.
            assertFalse(digger.breakBlock(third));
            blocks.tick();
            assertEquals(Material.STONE, third.getType());
            assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(third)).orElseThrow().status());
            assertTrue(newDrops(blocks).isEmpty());

            // The removal the journal could not record is not lost: its cell stays guarded, and an unload keeps the chunk.
            assertEquals(ContentBlockRuntime.Ownership.LOADING, blocks.blocks.ownership(position(second)));
            server.getPluginManager().callEvent(new org.bukkit.event.world.ChunkUnloadEvent(world.getChunkAt(0, 0)));
            blocks.settle();
            assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(third)).orElseThrow().status());
            // The disk comes back: the chunk's retry lands the removal, and memory and disk agree again.
            blocks.journal.beforeWrite(chunk -> {});
            for (int tick = 0; tick < 2 * ContentBlockRuntime.RETRY_TICKS && !"ready".equals(blocks.blocks.health().state()); tick++)
                blocks.tick();
            assertEquals("ready", blocks.blocks.health().state());
            assertEquals(ContentBlockRuntime.Ownership.NONE, blocks.blocks.ownership(position(second)));
            assertEquals("committed", status(blocks, third), "only the third instance is left on disk");
            assertTrue(newDrops(blocks).isEmpty(), "and nothing dropped again");
        }
    }

    @Test
    void aSpectatorNeverBreaksAnInstanceAndAdventureBreaksOnlyWherePaperLetsIt() throws Exception {
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            Block block = place(blocks, 2, 2);
            Digger spectator = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            spectator.setGameMode(GameMode.SPECTATOR);
            assertFalse(spectator.breakBlock(block), "denied, whoever raises the break for a spectator");
            blocks.tick();
            assertEquals(Material.STONE, block.getType());
            assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(block)).orElseThrow().status());

            // Adventure without a tool that may break it: Paper refuses after the event, and the cell stands.
            Digger adventurer = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            adventurer.setGameMode(GameMode.ADVENTURE);
            BlockBreakEvent refusedByPaper = new BlockBreakEvent(block, adventurer);
            call(refusedByPaper);
            assertFalse(refusedByPaper.isCancelled());
            blocks.tick();
            assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(block)).orElseThrow().status());
            assertTrue(newDrops(blocks).isEmpty());
            assertTrue(adventurer.charged.isEmpty());
            // With one Paper lets break it, the break happens and is accounted once.
            assertTrue(adventurer.breakBlock(block));
            blocks.tick();
            assertEquals(List.of("minecraft:cobblestone x2"), newDrops(blocks));
            assertEquals(List.of(2), adventurer.charged);
            assertTrue(spectator.charged.isEmpty());
        }
    }

    @Test
    void ruleDropsGoThroughOneBlockDropItemEventThatListenersEditTrimAndCancel() throws Exception {
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            Block first = place(blocks, 2, 2);
            Block second = place(blocks, 4, 2);
            Block third = place(blocks, 6, 2);
            Digger digger = digger(new ItemStack(Material.STICK));
            List<String> events = new ArrayList<>();
            boolean[] cancel = {false};
            Listener listeners = new Listener() {
                /** A drop editor at smelting's priority: the stack is changed in place. */
                @EventHandler(priority = EventPriority.HIGH) public void edit(BlockDropItemEvent event) {
                    if (!event.getItems().isEmpty()) event.getItems().get(0).setItemStack(new ItemStack(Material.DIAMOND, 16));
                }
                /** A collector: the stack goes to the player, and its entity never enters the world. */
                @EventHandler(priority = EventPriority.HIGHEST) public void collect(BlockDropItemEvent event) {
                    if (event.getItems().size() > 1) event.getPlayer().getInventory().addItem(
                        event.getItems().remove(event.getItems().size() - 1).getItemStack());
                    if (cancel[0]) event.setCancelled(true);
                }
                @EventHandler(priority = EventPriority.MONITOR) public void see(BlockDropItemEvent event) {
                    events.add(event.getBlock().getX() + " " + event.getBlockState().getType().getKey() + " " + event.getPlayer().getName()
                        + " items=" + event.getItems().size() + " cancelled=" + event.isCancelled());
                }
            };
            server.getPluginManager().registerEvents(listeners, plugin);

            // The fallback drops twenty pearls, as a stack of sixteen and one of four.
            assertTrue(digger.breakBlock(first));
            assertTrue(events.isEmpty(), "raised once the break is confirmed, on the next tick");
            blocks.tick();
            assertEquals(List.of("2 minecraft:stone digger1 items=1 cancelled=false"), events);
            assertEquals(List.of("minecraft:diamond x16"), newDrops(blocks), "only what is still listed, as edited, drops");
            assertTrue(digger.getInventory().containsAtLeast(new ItemStack(Material.ENDER_PEARL), 4), "the collector's share");
            blocks.tick();
            blocks.tick();
            assertEquals(1, events.size(), "exactly once per root instance");

            cancel[0] = true;
            assertTrue(digger.breakBlock(second));
            blocks.tick();
            assertEquals("4 minecraft:stone digger1 items=1 cancelled=true", events.get(1));
            assertTrue(newDrops(blocks).isEmpty(), "a cancelled drop event drops nothing");
            assertTrue(blocks.blocks.at(position(second)).isEmpty(), "the break itself still happened");

            // A plugin that turned the break's drops off: Paper raises no drop event then, and neither does Content.
            Listener noDrops = new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void off(BlockBreakEvent event) { event.setDropItems(false); }
            };
            server.getPluginManager().registerEvents(noDrops, plugin);
            assertTrue(digger.breakBlock(third));
            blocks.tick();
            HandlerList.unregisterAll(noDrops);
            HandlerList.unregisterAll(listeners);
            assertEquals(2, events.size());
            assertTrue(newDrops(blocks).isEmpty());
            assertTrue(blocks.blocks.at(position(third)).isEmpty());
        }
    }

    @Test
    void automaticSmeltingCooksACustomBlocksDropsEvenWhenOneTickBreaksSeveral() throws Exception {
        String rawIron = "[{\"tool\":{\"class\":\"theatron:chisel\"},\"hardness\":0.75,\"toolDamage\":1,\"silkTouch\":false,"
            + "\"drops\":[{\"material\":\"minecraft:raw_iron\",\"amountMin\":2,\"amountMax\":2," + DROP_DEFAULTS + "}]}]";
        ContentPlan plan = plan(rawIron, null, true);
        try (Harness blocks = new Harness(plan)) {
            List<Recipe> recipes = List.of(new FurnaceRecipe(NamespacedKey.minecraft("iron_ingot"), new ItemStack(Material.IRON_INGOT),
                Material.RAW_IRON, 0.7f, 200));
            // Registered after Content's own listener, as a deployment's smelting handler is.
            BukkitSmeltingListener smelting = new BukkitSmeltingListener(plan, blocks.items, recipes::iterator);
            server.getPluginManager().registerEvents(smelting, plugin);
            try {
                Block first = place(blocks, 2, 2);
                Block second = place(blocks, 4, 2);
                Digger digger = digger(blocks.stack(CHISEL, 1));
                // The shared budget's 2 ms target is real time: the first completion's cold cooking path can pass it and put the
                // second off a tick. This test is about the tool each drop event carries, so the budget's clock stands still.
                blocks.blocks.budget().useClock(() -> 0L);
                // Two breaks in one tick, as area mining makes them: the player's last-break claim is the second's by now.
                assertTrue(digger.breakBlock(first));
                assertTrue(digger.breakBlock(second));
                blocks.tick();
                assertEquals(List.of("minecraft:iron_ingot x2", "minecraft:iron_ingot x2"), newDrops(blocks));
            } finally {
                HandlerList.unregisterAll(smelting);
            }
        }
    }

    @Test
    void theBackingsOwnDropsNeverFallBesideTheRulesEvenWhenALaterListenerTurnsThemBackOn() throws Exception {
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            Block block = place(blocks, 2, 2);
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            BlockState before = block.getState();
            Listener reopen = new Listener() {
                @EventHandler(priority = EventPriority.MONITOR) public void on(BlockBreakEvent event) { event.setDropItems(true); }
            };
            server.getPluginManager().registerEvents(reopen, plugin);
            assertTrue(digger.breakBlock(block));
            HandlerList.unregisterAll(reopen);

            // Paper, seeing the drops on again, would raise its own drop event with the backing's drop: it is cancelled.
            Item cobblestone = world.createEntity(block.getLocation(), Item.class);
            cobblestone.setItemStack(new ItemStack(Material.COBBLESTONE));
            BlockDropItemEvent nativeDrops = new BlockDropItemEvent(block, before, digger, new ArrayList<>(List.of(cobblestone)));
            call(nativeDrops);
            assertTrue(nativeDrops.isCancelled());
            blocks.tick();
            assertEquals(List.of("minecraft:cobblestone x2"), newDrops(blocks), "the rule's drops, once, and nothing of the backing's");
        }
    }

    @Test
    void aToolThatLeftItsSlotAfterTheBreakIsNotChargedButTheBreakStillDrops() throws Exception {
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            Block first = place(blocks, 2, 2);
            Block second = place(blocks, 4, 2);
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));

            // No wear inside the break (a tool Paper does not wear per block): charged at completion, so a tool moved out of the
            // slot it broke from skips the charge. The block really broke, so its drops fall all the same (closing review: before,
            // nothing dropped). A tool still in its slot pays whichever slot is held (delta review, the next test).
            assertTrue(digger.breakBlock(first));
            var inventory = digger.getInventory();
            inventory.setItem(1, inventory.getItem(0));
            inventory.setItem(0, null);
            inventory.setHeldItemSlot(1);
            blocks.tick();
            assertEquals(List.of("minecraft:cobblestone x2"), newDrops(blocks), "the break's drops, once");
            assertTrue(digger.charged.isEmpty(), "the tool left its slot: its charge is skipped");
            assertTrue(blocks.blocks.at(position(first)).isEmpty(), "the block is gone, so its record goes");
            blocks.tick();
            assertTrue(newDrops(blocks).isEmpty(), "never twice");

            // Paper's own wear inside the break is the charge point: the tool that broke it pays there, whatever follows.
            assertTrue(digger.breakBlock(second));
            assertTrue(wear(digger).isCancelled());
            assertEquals(List.of(2), digger.charged);
            inventory.setHeldItemSlot(0);
            blocks.tick();
            assertEquals(List.of("minecraft:cobblestone x2"), newDrops(blocks));
            assertEquals(List.of(2), digger.charged, "charged once");
        }
    }

    /**
     * Delta review: a durable Item Paper does not wear per block (durability but no tool component, so no wear is raised inside
     * the break) pays at completion from the slot it broke from, whichever slot is held by then, and drops once. Before, a
     * scroll of the hotbar skipped its charge. Two breaks of the same tool in one tick both pay from that slot. (MockBukkit's
     * {@code isSimilar} ignores damage, so this cannot tell whether the first charge's damage would hide the tool from the
     * second; on Paper it would, which is why the comparison ignores damage. That part is a live-Paper check.)
     */
    @Test
    void aDurableItemPaperDoesNotWearIsChargedInItsOwnSlotWhicheverSlotIsHeldAtCompletion() throws Exception {
        String worn = FALLBACK.replace("\"toolDamage\":0", "\"toolDamage\":1");
        try (Harness blocks = new Harness(plan(RULES, worn))) {
            // Max damage but no tool component, as such a carrier has: Paper never wears it per block. (MockBukkit keeps no damage
            // on a stack whose material has no durability of its own, so the carrier here is one that has.)
            ItemStack durable = new ItemStack(Material.FLINT_AND_STEEL);
            assertTrue(ContentBlockBreaks.wearable(durable), "it owes its charge");
            List<String> pearls = List.of("minecraft:ender_pearl x16", "minecraft:ender_pearl x4");
            Block first = place(blocks, 2, 2);
            Digger digger = digger(durable);
            var inventory = digger.getInventory();

            assertTrue(digger.breakBlock(first));
            inventory.setHeldItemSlot(1);
            blocks.tick();
            assertEquals(pearls, newDrops(blocks), "the break's drops, once");
            assertEquals(List.of(1), digger.charged, "charged although another slot is held");
            assertEquals(1, damage(inventory.getItem(0)), "the stack in the slot it broke from paid");
            blocks.tick();
            assertTrue(newDrops(blocks).isEmpty(), "never twice");
            assertEquals(List.of(1), digger.charged, "charged once");

            Block second = place(blocks, 4, 2);
            Block third = place(blocks, 6, 2);
            inventory.setHeldItemSlot(0);
            assertTrue(digger.breakBlock(second));
            assertTrue(digger.breakBlock(third));
            inventory.setHeldItemSlot(2);
            blocks.tick();
            blocks.tick();
            assertEquals(List.of("minecraft:ender_pearl x16", "minecraft:ender_pearl x16", "minecraft:ender_pearl x4",
                "minecraft:ender_pearl x4"), newDrops(blocks));
            assertEquals(List.of(1, 1, 1), digger.charged, "each break paid once");
            assertEquals(3, damage(inventory.getItem(0)));
        }
    }

    /**
     * Closing review (Spec 1): a bare hand, a stack without durability and an unbreakable tool have nothing to charge, so their
     * break is paid when accepted and drops once, whatever the rule's {@code toolDamage} and wherever the hand goes afterwards.
     * The fallback charges vanilla's default wear (1), as projection writes it when a Creator leaves it out.
     */
    @Test
    void aBreakWithNothingToChargeDropsOnceWithTheDefaultToolDamage() throws Exception {
        String worn = FALLBACK.replace("\"toolDamage\":0", "\"toolDamage\":1");
        try (Harness blocks = new Harness(plan(RULES, worn))) {
            ItemStack unbreakable = new ItemStack(Material.DIAMOND_PICKAXE);
            var meta = unbreakable.getItemMeta();
            meta.setUnbreakable(true);
            unbreakable.setItemMeta(meta);
            record Case(String name, ItemStack held, List<String> drops) {}
            List<String> pearls = List.of("minecraft:ender_pearl x16", "minecraft:ender_pearl x4");
            List<Case> cases = List.of(
                new Case("a bare hand", new ItemStack(Material.AIR), pearls),
                new Case("a stick (no durability)", new ItemStack(Material.STICK), pearls),
                new Case("an unbreakable pickaxe (its material rule charges 2)", unbreakable, List.of("minecraft:cobblestone x2")));
            int x = 2;
            for (Case held : cases) {
                assertFalse(ContentBlockBreaks.wearable(held.held()), held.name());
                for (boolean swapped : List.of(false, true)) {
                    Block block = place(blocks, x, 2);
                    x += 2;
                    Digger digger = digger(held.held().clone());
                    assertTrue(digger.breakBlock(block), held.name());
                    // Paper raises no wear for any of these; a hand that moves on before completion changes nothing either.
                    if (swapped) digger.getInventory().setHeldItemSlot(1);
                    blocks.tick();
                    assertEquals(held.drops(), newDrops(blocks), held.name() + (swapped ? ", swapped" : ""));
                    assertTrue(digger.charged.isEmpty(), held.name() + ": nothing was charged");
                    assertTrue(blocks.blocks.at(position(block)).isEmpty(), held.name());
                    blocks.tick();
                    assertTrue(newDrops(blocks).isEmpty(), held.name() + ": once");
                }
            }
            assertTrue(ContentBlockBreaks.wearable(new ItemStack(Material.DIAMOND_PICKAXE)), "a pickaxe with durability owes its charge");
        }
    }

    @Test
    void worldAreaMiningOverAnInstanceTakesTheSamePath() throws Exception {
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            Block owned = place(blocks, 9, 8);
            for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++) {
                Block cell = world.getBlockAt(8 + dx, 64, 8 + dz);
                if (!cell.equals(owned)) cell.setType(Material.STONE);
            }
            // The origin is the block the player broke natively; the job mines around it, as World's own tests stage it.
            world.getBlockAt(8, 64, 8).setType(Material.AIR);
            Digger miner = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            miner.teleport(new Location(world, 8.5, 66, 8.5, 0, 90));
            List<String> seen = monitor();
            var mining = new WorldBlockOperationsRuntime(blocks.main, server::getPlayer, server::getWorld, server::isPrimaryThread,
                System::nanoTime, (cell, tool) -> true, report -> {});
            server.getPluginManager().registerEvents(mining, plugin);
            try {
                var outcome = mining.breakArea(new WorldBlockOperationsContract.AreaBreak(miner.getUniqueId(),
                    new BlockPosition(world.getUID(), 8, 64, 8), 1, 1, WorldBlockOperationsContract.Mineable.ANY, MINING))
                    .getCompletion().toCompletableFuture();
                for (int tick = 0; tick < 40 && !outcome.isDone(); tick++) blocks.tick();
                blocks.tick();
                assertTrue(outcome.isDone());
                assertEquals(AbilityOutcome.APPLIED, outcome.join().outcome());
            } finally {
                mining.close();
                HandlerList.unregisterAll(mining);
            }

            for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++)
                assertEquals(Material.AIR, world.getBlockAt(8 + dx, 64, 8 + dz).getType(), (8 + dx) + "," + (8 + dz));
            // The instance's break was the job's own Player#breakBlock: the profile's drops once, the backing's drop off.
            assertEquals(8, seen.size());
            assertEquals(List.of("9,64,8 minecraft:stone drops=false exp=0 cancelled=false"),
                seen.stream().filter(line -> line.contains("drops=false")).toList());
            assertEquals(List.of("minecraft:cobblestone x2"), newDrops(blocks));
            assertEquals(List.of(2), miner.charged);
            assertTrue(blocks.blocks.at(position(owned)).isEmpty());
        }
    }

    @Test
    void bedrockOperationsNeverBreakAnInstanceButOtherGeneratedBreaksDo() throws Exception {
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            Block block = place(blocks, 2, 2);
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));

            assertFalse(AbilityCausation.within(frame(ItemBedrockBreaks.ABILITY), () -> digger.breakBlock(block)));
            blocks.tick();
            assertEquals(Material.STONE, block.getType());
            assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(block)).orElseThrow().status());
            assertTrue(newDrops(blocks).isEmpty());
            assertTrue(digger.charged.isEmpty());

            // Any other generated break, area mining's among them, breaks with the tool in hand.
            assertTrue(AbilityCausation.within(frame(MINING), () -> digger.breakBlock(block)));
            blocks.tick();
            assertEquals(List.of("minecraft:cobblestone x2"), newDrops(blocks));
        }
    }

    /**
     * Sprint 134 Ticket 09 (2026-09-11): {@code blastResistant} defaults to false, matching Oraxen and vanilla, so this
     * profile (stating no physics override) is destroyed by the explosion terrain job like any other break, using its
     * fallback rather than the pickaxe's rule (World's {@code ProtectedBlockBreak#blast} holds no tool). Bedrock
     * operations stay denied ({@link #bedrockOperationsNeverBreakAnInstanceButOtherGeneratedBreaksDo}); the two forces
     * used to share one refusal, now only bedrock does.
     */
    @Test
    void explosionTerrainBreaksAnInstanceByDefaultWithItsFallbackAndNoTool() throws Exception {
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            Block block = place(blocks, 2, 2);
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            AbilityCausation blast = frame("theatron:test.explosive");
            blocks.blocks.breaks().recognizeExplosionTerrain(blast::equals);

            assertTrue(AbilityCausation.within(blast, () -> digger.breakBlock(block)));
            blocks.tick();
            assertEquals(Material.AIR, block.getType());
            assertTrue(blocks.blocks.at(position(block)).isEmpty());
            // Ender pearls stack to 16: Paper's own item entity split lands as two stacks, not one of 20.
            assertEquals(List.of("minecraft:ender_pearl x16", "minecraft:ender_pearl x4"), newDrops(blocks), "the fallback, never the pickaxe's rule");
            assertTrue(digger.charged.isEmpty(), "an explosion holds no tool: nothing charged");
        }
    }

    @Test
    void theDigTakesTheRulesHardnessUntilAnythingEndsTheDig() throws Exception {
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            assertEquals(1.5, ContentBlockBreaks.backingHardness(blocks.active.snapshot().capability(KEY, ContentBlockProfile.class)
                .orElseThrow()), 1e-6, "stone's destroy time on the exact target");
            WorldMock elsewhere = server.addSimpleWorld("elsewhere");
            Block block = place(blocks, 2, 2);
            Block vanilla = world.getBlockAt(6, 64, 6);
            vanilla.setType(Material.STONE);
            Map<String, BiConsumer<Harness, Digger>> endings = new LinkedHashMap<>();
            endings.put("abort", (harness, digger) -> call(new BlockDamageAbortEvent(digger, block, digger.getInventory().getItemInMainHand())));
            endings.put("a dig elsewhere", (harness, digger) -> dig(digger, vanilla, false));
            endings.put("slot change", (harness, digger) -> call(new PlayerItemHeldEvent(digger, 0, 1)));
            endings.put("hand swap", (harness, digger) -> call(new PlayerSwapHandItemsEvent(digger, new ItemStack(Material.AIR),
                digger.getInventory().getItemInMainHand())));
            endings.put("drop", (harness, digger) -> call(new PlayerDropItemEvent(digger,
                world.dropItem(digger.getLocation(), new ItemStack(Material.DIRT)))));
            endings.put("quit", (harness, digger) -> call(new PlayerQuitEvent(digger, Component.empty(), PlayerQuitEvent.QuitReason.DISCONNECTED)));
            endings.put("death", (harness, digger) -> { digger.setHealth(0); harness.tick(); });
            endings.put("world change", (harness, digger) -> { digger.teleport(new Location(elsewhere, 0.5, 80, 0.5)); harness.tick(); });
            endings.put("publication", (harness, digger) -> { harness.active.activate(harness.active.snapshot()); harness.tick(); });
            endings.put("the tool left the hand", (harness, digger) -> {
                digger.getInventory().setItemInMainHand(new ItemStack(Material.STICK));
                harness.tick();
            });
            for (var ending : endings.entrySet()) {
                Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
                dig(digger, block, false);
                assertEquals(1.5 / 3 - 1, digger.digModifier(), 1e-9, ending.getKey());
                blocks.tick();
                assertTrue(blocks.blocks.breaks().digging(digger.getUniqueId()), "a dig lasts while nothing changes: " + ending.getKey());
                ending.getValue().accept(blocks, digger);
                assertFalse(blocks.blocks.breaks().digging(digger.getUniqueId()), ending.getKey());
                assertTrue(Double.isNaN(digger.digModifier()), ending.getKey());
            }

            // A cancelled dig is not timed; a native instant break too fast for the rule becomes a timed dig.
            Digger denied = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            Listener protection = new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void deny(BlockDamageEvent event) { event.setCancelled(true); }
            };
            server.getPluginManager().registerEvents(protection, plugin);
            dig(denied, block, false);
            HandlerList.unregisterAll(protection);
            assertTrue(Double.isNaN(denied.digModifier()));
            Digger hasted = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            assertFalse(dig(hasted, block, true).getInstaBreak());
            assertEquals(1.5 / 3 - 1, hasted.digModifier(), 1e-9);
            // Completing the dig ends it at once.
            assertTrue(hasted.breakBlock(block));
            assertFalse(blocks.blocks.breaks().digging(hasted.getUniqueId()));
            assertTrue(Double.isNaN(hasted.digModifier()));
        }
    }

    @Test
    void aRuleOfHardnessZeroBreaksAtOnceWithoutAModifier() throws Exception {
        try (Harness blocks = new Harness(plan("[" + CHISEL_RULE.replace("\"hardness\":0.75", "\"hardness\":0") + "]", null))) {
            Block block = place(blocks, 2, 2);
            Digger digger = digger(blocks.stack(CHISEL, 1));
            assertTrue(dig(digger, block, false).getInstaBreak());
            assertTrue(Double.isNaN(digger.digModifier()));
            assertFalse(blocks.blocks.breaks().digging(digger.getUniqueId()));
        }
    }

    @Test
    void aRemovingRecordFoundAtStartIsInterruptedEvidenceAndNeverReplayed() throws Exception {
        Block cell = world.getBlockAt(2, 64, 2);
        writeChunk(List.of(record(cell, "removing")));
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            assertEquals(ContentBlockInstance.Status.REMOVING, blocks.blocks.at(position(cell)).orElseThrow().status());
            assertEquals(ContentBlockRuntime.Ownership.OWNED, blocks.blocks.ownership(position(cell)));
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            assertFalse(digger.breakBlock(cell));
            blocks.tick();
            assertEquals(Material.AIR, cell.getType(), "no block is rebuilt from a journal entry");
            assertTrue(newDrops(blocks).isEmpty(), "and no drop is replayed");
            assertEquals(new ContentBlockRuntime.Health("ready", 1, 0, 0, 1), blocks.blocks.health());
        }
    }

    /**
     * Sprint 134 Ticket 04: {@link ContentBlockBreaks#sample} against the fixture shared with the TypeScript
     * validator tests (`specs/fixtures/items/sprint-134-ticket-04-drops.json`), a scripted {@link
     * ContentBlockBreaks.DropSampling} standing in for the dice. `sample` is called directly (no real break):
     * the fixture proves the computation; the full-flow tests above already prove the hand-off to completion.
     */
    @Test
    void probabilisticSamplingMatchesTheSharedFixturesSampleCases() throws Exception {
        JsonObject fixture = fixture();
        JsonObject entries = fixture.getAsJsonObject("entries");
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            ContentBlockInstance instance = blocks.blocks.at(position(place(blocks, 2, 2))).orElseThrow();
            for (JsonElement raw : fixture.getAsJsonArray("sampleCases")) {
                JsonObject test = raw.getAsJsonObject();
                String name = test.get("name").getAsString();
                var outcome = new ContentBlockProfile.BreakOutcome(1, 0, false,
                    List.of(dropFromJson(entries.getAsJsonObject(test.get("entry").getAsString()))));
                blocks.blocks.breaks().useSampling(new ScriptedSampling(
                    List.of(test.get("chanceDraw").getAsDouble()), List.of(test.get("amountDraw").getAsInt())));
                List<ItemStack> sampled = blocks.blocks.breaks().sample(outcome, instance,
                    test.get("silkTouchOnTool").getAsBoolean(), test.get("fortuneLevel").getAsInt());
                int expected = test.get("expectedAmount").getAsInt();
                if (expected == 0) assertTrue(sampled.isEmpty(), name);
                else assertEquals(expected, sampled.stream().mapToInt(ItemStack::getAmount).sum(), name);
            }
        }
    }

    /** The fixture's cap cases: the 256-unit clamp, taking entries in order and truncating the one that crosses it. */
    @Test
    void probabilisticSamplingMatchesTheSharedFixturesCapCases() throws Exception {
        JsonObject fixture = fixture();
        JsonObject entries = fixture.getAsJsonObject("entries");
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            ContentBlockInstance instance = blocks.blocks.at(position(place(blocks, 4, 2))).orElseThrow();
            for (JsonElement raw : fixture.getAsJsonArray("capCases")) {
                JsonObject test = raw.getAsJsonObject();
                List<ContentBlockProfile.Drop> drops = new ArrayList<>();
                for (JsonElement name : test.getAsJsonArray("entries")) drops.add(dropFromJson(entries.getAsJsonObject(name.getAsString())));
                var outcome = new ContentBlockProfile.BreakOutcome(1, 0, false, drops);
                blocks.blocks.breaks().useSampling(new ScriptedSampling(doubles(test, "chanceDraws"), ints(test, "amountDraws")));
                List<ItemStack> sampled = blocks.blocks.breaks().sample(outcome, instance,
                    test.get("silkTouchOnTool").getAsBoolean(), test.get("fortuneLevel").getAsInt());
                assertEquals(expectedTotals(test), totals(sampled), test.get("name").getAsString());
            }
        }
    }

    /** The fixture's Silk Touch item cases: the rule's own flag either replaces every entry or lets them run. */
    @Test
    void probabilisticSamplingMatchesTheSharedFixturesSilkTouchItemCases() throws Exception {
        JsonObject fixture = fixture();
        JsonObject entries = fixture.getAsJsonObject("entries");
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            ContentBlockInstance instance = blocks.blocks.at(position(place(blocks, 6, 2))).orElseThrow();
            for (JsonElement raw : fixture.getAsJsonArray("silkTouchItemCases")) {
                JsonObject test = raw.getAsJsonObject();
                String name = test.get("name").getAsString();
                List<ContentBlockProfile.Drop> drops = new ArrayList<>();
                for (JsonElement entry : test.getAsJsonArray("entries")) drops.add(dropFromJson(entries.getAsJsonObject(entry.getAsString())));
                var outcome = new ContentBlockProfile.BreakOutcome(1, 0, test.get("outcomeSilkTouch").getAsBoolean(), drops);
                blocks.blocks.breaks().useSampling(new ScriptedSampling(doubles(test, "chanceDraws"), ints(test, "amountDraws")));
                List<ItemStack> sampled = blocks.blocks.breaks().sample(outcome, instance, test.get("silkTouchOnTool").getAsBoolean(), 0);
                if (test.has("expected") && "self-item".equals(test.get("expected").getAsString())) {
                    assertEquals(1, sampled.size(), name);
                    assertEquals(KEY, blocks.items.itemKey(sampled.get(0)), name);
                    assertEquals(1, sampled.get(0).getAmount(), name);
                } else {
                    assertEquals(expectedTotals(test), totals(sampled), name);
                }
            }
        }
    }

    @Test
    void aSampledDropIsRolledOnceAndReusedAcrossARetriedJournalWrite() throws Exception {
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            Block block = place(blocks, 2, 2);
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            // The diamond rule's one entry, amountMin == amountMax == 2: exactly one chance and one amount draw are
            // queued. A resample on retry would exhaust this scripted source and deny the break instead of completing it.
            blocks.blocks.breaks().useSampling(new ScriptedSampling(List.of(0.0), List.of(2)));
            int[] refusals = {2};
            blocks.journal.beforeWrite(chunk -> { if (refusals[0]-- > 0) throw new IllegalStateException("disk busy"); });

            assertTrue(digger.breakBlock(block));
            blocks.settle();
            blocks.tick();
            blocks.tick();
            assertEquals(List.of("minecraft:cobblestone x2"), newDrops(blocks), "the sample survives the write's retries unchanged");
            assertEquals(List.of(2), digger.charged);
        }
    }

    @Test
    void aSampledDropIsRolledOnceAndNeverForASecondPlayersDeniedBreakInTheSameTick() throws Exception {
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            Block block = place(blocks, 2, 2);
            Digger first = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            Digger second = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            // One draw pair: the second player's break is denied before any selection or sampling (an already
            // removing instance is one of the causes ContentBlockRuntime#breakCheck denies), so it is never touched.
            blocks.blocks.breaks().useSampling(new ScriptedSampling(List.of(0.0), List.of(2)));

            assertTrue(first.breakBlock(block));
            assertFalse(second.breakBlock(block), "the instance is already being removed");
            blocks.tick();

            assertEquals(List.of("minecraft:cobblestone x2"), newDrops(blocks));
            assertEquals(List.of(2), first.charged);
            assertTrue(second.charged.isEmpty());
        }
    }

    /**
     * Delta review: the rule is selected and its drops sampled at HIGHEST, where Content still decides, so a sample that cannot
     * be taken refuses the break there. Before, it failed at MONITOR with the backing's drops already off: the block broke and
     * the player got nothing.
     */
    @Test
    void aSampleThatCannotBeTakenRefusesTheBreakWhereContentDecidesAndTheInstanceStays() throws Exception {
        try (Harness blocks = new Harness(plan(RULES, FALLBACK))) {
            Block block = place(blocks, 2, 2);
            Digger digger = digger(new ItemStack(Material.DIAMOND_PICKAXE));
            List<String> seen = monitor();
            // No draw queued: the first one throws.
            blocks.blocks.breaks().useSampling(new ScriptedSampling(List.of(), List.of()));

            assertFalse(digger.breakBlock(block), "refused at HIGHEST");
            assertEquals(1, seen.size());
            assertTrue(seen.get(0).endsWith("cancelled=true"), seen.get(0));
            blocks.tick();
            assertEquals(Material.STONE, block.getType());
            assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(block)).orElseThrow().status());
            assertTrue(newDrops(blocks).isEmpty());
            assertTrue(digger.charged.isEmpty());

            // With a source again, the next break samples once (one draw pair) and drops once.
            blocks.blocks.breaks().useSampling(new ScriptedSampling(List.of(0.0), List.of(2)));
            assertTrue(digger.breakBlock(block));
            blocks.tick();
            assertEquals(List.of("minecraft:cobblestone x2"), newDrops(blocks));
            assertEquals(List.of(2), digger.charged);
            assertTrue(blocks.blocks.at(position(block)).isEmpty());
        }
    }

    /** The scripted random source (Ticket 04): each draw is a fixed, queued value; an over-draw throws. */
    private static final class ScriptedSampling implements ContentBlockBreaks.DropSampling {
        private final ArrayDeque<Double> chances;
        private final ArrayDeque<Integer> amounts;

        ScriptedSampling(List<Double> chances, List<Integer> amounts) {
            this.chances = new ArrayDeque<>(chances);
            this.amounts = new ArrayDeque<>(amounts);
        }

        @Override public double chance() { return chances.remove(); }
        @Override public int amount(int min, int max) { return amounts.remove(); }
    }

    private static ContentBlockProfile.Drop dropFromJson(JsonObject entry) {
        return new ContentBlockProfile.Drop(Optional.empty(), Optional.of(entry.get("material").getAsString()),
            entry.get("amountMin").getAsInt(), entry.get("amountMax").getAsInt(), entry.get("chance").getAsDouble(),
            ContentBlockProfile.SilkTouchRequirement.valueOf(entry.get("silkTouch").getAsString().toUpperCase(Locale.ROOT)),
            entry.get("fortune").getAsBoolean());
    }

    private static List<Double> doubles(JsonObject test, String field) {
        List<Double> values = new ArrayList<>();
        for (JsonElement value : test.getAsJsonArray(field)) values.add(value.getAsDouble());
        return values;
    }

    private static List<Integer> ints(JsonObject test, String field) {
        List<Integer> values = new ArrayList<>();
        for (JsonElement value : test.getAsJsonArray(field)) values.add(value.getAsInt());
        return values;
    }

    private static Map<String, Integer> expectedTotals(JsonObject test) {
        Map<String, Integer> totals = new TreeMap<>();
        for (var entry : test.getAsJsonObject("expectedTotals").entrySet()) totals.put(entry.getKey(), entry.getValue().getAsInt());
        return totals;
    }

    /** The sampled stacks' amounts, summed by native material key. */
    private static Map<String, Integer> totals(List<ItemStack> stacks) {
        Map<String, Integer> totals = new TreeMap<>();
        for (ItemStack stack : stacks) totals.merge(stack.getType().getKey().toString(), stack.getAmount(), Integer::sum);
        return totals;
    }

    /** The Sprint 134 Ticket 04 fixture, on the test classpath via `apps/plugin/build.gradle.kts`'s resources.srcDir. */
    private static JsonObject fixture() {
        try (InputStream input = ContentBlockBreakTest.class.getResourceAsStream("/sprint-134-ticket-04-drops.json")) {
            Objects.requireNonNull(input, "sprint-134-ticket-04-drops.json fixture is missing from the test classpath");
            return JsonParser.parseReader(new InputStreamReader(input, StandardCharsets.UTF_8)).getAsJsonObject();
        } catch (IOException failure) {
            throw new UncheckedIOException(failure);
        }
    }

    /** The runtime with its journal on a queue of disk work; later ticks are the server scheduler's. */
    private final class Harness implements AutoCloseable {
        final QueuedExecutor io = new QueuedExecutor();
        final QueuedMain main = new QueuedMain();
        final ContentItemFactory items = carrierItems();
        final ActiveContentRuntime active;
        final FileContentBlockJournal journal;
        final ContentBlockRuntime blocks;
        final BukkitContentBlockListener listener;

        Harness(ContentPlan plan) {
            active = new ActiveContentRuntime(items, plan);
            journal = new FileContentBlockJournal(root, io, LOGGER, () -> {});
            blocks = new ContentBlockRuntime(active, journal, main, LOGGER);
            // settle() never ticks, so work the 2 ms time target put off would never run; only the change ceiling should.
            blocks.budget().useClock(() -> 0L);
            listener = new BukkitContentBlockListener(blocks);
            server.getPluginManager().registerEvents(listener, plugin);
            blocks.start();
            settle();
        }

        void settle() {
            while (!io.tasks.isEmpty() || !main.tasks.isEmpty()) {
                io.runAll();
                main.runAll();
            }
        }

        /** One server tick, then whatever it handed to disk and back. */
        void tick() {
            server.getScheduler().performOneTick();
            settle();
        }

        ItemStack stack(String key, int amount) { return items.create(active.snapshot().items().get(key), amount); }

        @Override public void close() { HandlerList.unregisterAll(listener); }
    }

    private static final class QueuedExecutor implements AsyncExecutor {
        private final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }

    /** Hops back from disk wait in a queue; later and repeating work runs on the server's own scheduler. */
    private final class QueuedMain implements MainThread {
        private final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        @Override public Registration later(long delayTicks, Runnable task) {
            var scheduled = server.getScheduler().runTaskLater(plugin, task, delayTicks);
            return scheduled::cancel;
        }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            var scheduled = server.getScheduler().runTaskTimer(plugin, task, delayTicks, periodTicks);
            return scheduled::cancel;
        }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }

    /**
     * A player with what Paper's player has and MockBukkit's lacks: the {@code block_break_speed} attribute (MockBukkit
     * 1.21.4 implements no transient modifier; this one records that the modifier came in transient), and item damage
     * that raises {@code PlayerItemDamageEvent} and applies what survives it. What was applied is recorded.
     */
    private static final class Digger extends PlayerMock {
        final List<Integer> charged = new ArrayList<>();
        final Set<NamespacedKey> transients = new HashSet<>();
        private AttributeInstanceMock breakSpeed;

        Digger(ServerMock server, String name) { super(server, name); }

        @Override public AttributeInstance getAttribute(Attribute attribute) {
            if (!Attribute.BLOCK_BREAK_SPEED.equals(attribute)) return super.getAttribute(attribute);
            if (breakSpeed == null) breakSpeed = new AttributeInstanceMock(Attribute.BLOCK_BREAK_SPEED, 1.0) {
                @Override public void addTransientModifier(AttributeModifier modifier) {
                    transients.add(modifier.getKey());
                    addModifier(modifier);
                }
            };
            return breakSpeed;
        }

        @Override public void damageItemStack(EquipmentSlot slot, int amount) {
            PlayerItemDamageEvent event = new PlayerItemDamageEvent(this, getInventory().getItem(slot), amount);
            Bukkit.getPluginManager().callEvent(event);
            if (!event.isCancelled()) charged.add(event.getDamage());
        }

        /** The same for a stack wherever it is; like Paper's, the damaged stack handed back need not be the one passed. */
        @Override public ItemStack damageItemStack(ItemStack stack, int amount) {
            PlayerItemDamageEvent event = new PlayerItemDamageEvent(this, stack, amount);
            Bukkit.getPluginManager().callEvent(event);
            if (event.isCancelled()) return stack;
            charged.add(event.getDamage());
            ItemStack damaged = stack.clone();
            var meta = (org.bukkit.inventory.meta.Damageable) damaged.getItemMeta();
            meta.setDamage(meta.getDamage() + event.getDamage());
            damaged.setItemMeta(meta);
            return damaged;
        }

        /** The dig modifier's amount, or NaN when there is none; it is only ever added as a transient modifier. */
        double digModifier() {
            for (AttributeModifier modifier : getAttribute(Attribute.BLOCK_BREAK_SPEED).getModifiers()) {
                if (!ContentBlockBreaks.DIG_SPEED.equals(modifier.getKey())) continue;
                assertTrue(transients.contains(modifier.getKey()), "the dig modifier is transient");
                assertEquals(AttributeModifier.Operation.MULTIPLY_SCALAR_1, modifier.getOperation());
                return modifier.getAmount();
            }
            return Double.NaN;
        }
    }

    /**
     * {@link StatefulContentFixture#items()}, except that the chisel is made of its carrier (shears): a tool Paper can wear, so it
     * owes its rule's charge. Every other Item stays paper, as the fixture makes it.
     */
    private static ContentItemFactory carrierItems() {
        NamespacedKey key = new NamespacedKey("theatron", "block_break_test_item");
        return new ContentItemFactory() {
            @Override public ItemStack create(ContentPlan.ItemDefinition definition, int amount) {
                Material material = CHISEL.equals(definition.key())
                    ? Objects.requireNonNull(Material.matchMaterial(definition.carrierMaterial()), "carrier") : Material.PAPER;
                ItemStack stack = new ItemStack(material, amount);
                var meta = stack.getItemMeta();
                meta.getPersistentDataContainer().set(key, PersistentDataType.STRING, definition.key());
                stack.setItemMeta(meta);
                return stack;
            }

            @Override public String itemKey(ItemStack stack) {
                return stack == null || !stack.hasItemMeta() ? null
                    : stack.getItemMeta().getPersistentDataContainer().get(key, PersistentDataType.STRING);
            }
        };
    }

    private static ContentPlan plan(String rules, String fallback) throws Exception { return plan(rules, fallback, false); }

    /** The block Item and a chisel of class {@code theatron:chisel}, which also smelts what it breaks when asked. */
    private static ContentPlan plan(String rules, String fallback, boolean smeltingChisel) throws Exception {
        ContentPlan parsed = ContentBlockProfileContractTest.parseWithTags(
            ContentBlockProfileContractTest.blockItem(ContentBlockProfileContractTest.breaking(rules, fallback)));
        ContentPlan.ItemDefinition block = parsed.items().get(KEY);
        List<ContentPlan.CapabilityDefinition> capabilities = new ArrayList<>(List.of(
            new ToolClassCapability(ToolClassCapability.ID, "theatron:chisel")));
        if (smeltingChisel) capabilities.add(new ContentPlan.SmeltingCapability("theatron:smelting"));
        // Shears carry durability, so the chisel owes its rule's charge (a paper chisel would owe nothing: Paper cannot wear it).
        ContentPlan.ItemDefinition chisel = new ContentPlan.ItemDefinition(CHISEL, "minecraft:shears", block.presentation(), List.of(),
            capabilities, List.of());
        return new ContentPlan(parsed.presentationInputHash(), Map.of(KEY, block, CHISEL, chisel), Map.of());
    }

    /**
     * Paper makes a drop's {@code Item} entity without adding it, raises the drop event, then adds what is still listed.
     * MockBukkit refuses to make an item it does not spawn at once and cannot add one later; this world does both.
     */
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

    /** Placed as a player places it: a right click with the Item, committed on a later tick. */
    private Block place(Harness blocks, int x, int z) {
        Block support = world.getBlockAt(x, 63, z);
        support.setType(Material.STONE);
        PlayerMock placer = server.addPlayer();
        placer.teleport(new Location(world, 0.5, 5, 0.5));
        placer.getInventory().setItemInMainHand(blocks.stack(KEY, 1));
        call(new PlayerInteractEvent(placer, Action.RIGHT_CLICK_BLOCK, placer.getInventory().getItemInMainHand(), support,
            BlockFace.UP, EquipmentSlot.HAND));
        blocks.settle();
        Block placed = world.getBlockAt(x, 64, z);
        assertEquals(Material.STONE, placed.getType());
        assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(placed)).orElseThrow().status());
        // MockBukkit's setBlockData leaves the block's own state object as it was (air); Paper reads a block's state from
        // the block. Setting the same type rebuilds MockBukkit's, so getState() is the placed stone, as on Paper.
        placed.setType(Material.STONE);
        return placed;
    }

    private Digger digger(ItemStack tool) {
        Digger digger = new Digger(server, "digger" + ++players);
        server.addPlayer(digger);
        digger.teleport(new Location(world, 0.5, 90, 0.5));
        digger.getInventory().setItemInMainHand(tool);
        return digger;
    }

    private BlockDamageEvent dig(Player digger, Block block, boolean instant) {
        BlockDamageEvent event = new BlockDamageEvent(digger, block, digger.getInventory().getItemInMainHand(), instant);
        call(event);
        return event;
    }

    /** Paper's own per-block wear of the held tool, raised inside the break right after the event. */
    private PlayerItemDamageEvent wear(Player digger) {
        PlayerItemDamageEvent event = new PlayerItemDamageEvent(digger, digger.getInventory().getItemInMainHand(), 1);
        call(event);
        return event;
    }

    /** The stack's damage, or -1 when the slot is empty. */
    private static int damage(ItemStack stack) {
        return stack != null && stack.getItemMeta() instanceof org.bukkit.inventory.meta.Damageable meta ? meta.getDamage() : -1;
    }

    private void call(Event event) { server.getPluginManager().callEvent(event); }

    /** Every break as the last MONITOR listener sees it: where, what, and whether its drops and experience stand. */
    private List<String> monitor() {
        List<String> seen = new ArrayList<>();
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.MONITOR)
            public void on(BlockBreakEvent event) {
                Block block = event.getBlock();
                seen.add(block.getX() + "," + block.getY() + "," + block.getZ() + " " + block.getType().getKey() + " drops="
                    + event.isDropItems() + " exp=" + event.getExpToDrop() + " cancelled=" + event.isCancelled());
            }
        }, plugin);
        return seen;
    }

    /** The items dropped since the last call, as {@code key xAmount}, sorted. */
    private List<String> newDrops(Harness blocks) {
        List<String> found = new ArrayList<>();
        for (Item item : world.getEntitiesByClass(Item.class)) {
            if (!counted.add(item.getUniqueId())) continue;
            ItemStack stack = item.getItemStack();
            String key = blocks.items.itemKey(stack);
            found.add((key != null ? key : stack.getType().getKey().toString()) + " x" + stack.getAmount());
        }
        Collections.sort(found);
        return found;
    }

    private static AbilityCausation frame(String ability) {
        return new AbilityCausation(UUID.randomUUID(), 1, Optional.of(ability), Optional.empty(), Optional.empty());
    }

    private static BlockPosition position(Block block) { return ContentBlockRuntime.position(block); }

    private static ContentBlockInstance.Chunk chunk(Block block) { return ContentBlockInstance.Chunk.of(position(block)); }

    private static String status(Harness blocks, Block block) throws Exception {
        JsonObject journal = JsonParser.parseString(Files.readString(blocks.journal.file(chunk(block)))).getAsJsonObject();
        return journal.getAsJsonArray("records").get(0).getAsJsonObject().get("status").getAsString();
    }

    private JsonObject record(Block block, String status) {
        JsonObject record = new JsonObject();
        record.addProperty("instanceId", UUID.randomUUID().toString());
        record.addProperty("x", block.getX());
        record.addProperty("y", block.getY());
        record.addProperty("z", block.getZ());
        JsonObject rootCell = new JsonObject();
        rootCell.addProperty("x", block.getX());
        rootCell.addProperty("y", block.getY());
        rootCell.addProperty("z", block.getZ());
        record.add("root", rootCell);
        record.addProperty("itemKey", KEY);
        record.addProperty("profileRevision", "c".repeat(64));
        record.addProperty("stateRevision", 0);
        record.addProperty("fingerprint", "minecraft:stone");
        record.addProperty("status", status);
        return record;
    }

    private void writeChunk(List<JsonObject> records) throws Exception {
        JsonObject file = new JsonObject();
        file.addProperty("schemaVersion", FileContentBlockJournal.LEGACY_SCHEMA_VERSION);
        file.addProperty("worldId", world.getUID().toString());
        file.addProperty("chunkX", 0);
        file.addProperty("chunkZ", 0);
        JsonArray entries = new JsonArray();
        records.forEach(entries::add);
        file.add("records", entries);
        Path target = root.resolve("journal").resolve(world.getUID().toString()).resolve("0_0.json");
        Files.createDirectories(target.getParent());
        Files.writeString(target, CanonicalJson.serialize(file));
    }
}
