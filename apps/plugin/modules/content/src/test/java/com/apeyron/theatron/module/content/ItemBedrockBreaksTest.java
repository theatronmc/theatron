package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.region.RegionReadContract;
import com.apeyron.theatron.module.world.WorldBlockOperationsRuntime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import org.bukkit.Bukkit;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockDamageAbortEvent;
import org.bukkit.event.block.BlockDamageEvent;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerItemHeldEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerSwapHandItemsEvent;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Bedrock breaking through real dig events (Sprint 133 Ticket 14). Content times the dig from Paper's
 * BlockDamageEvent and BlockDamageAbortEvent, and World's real block-operation runtime breaks the block through
 * the player's own break, which raises the real BlockBreakEvent. Time is the server tick. MockBukkit implements
 * neither Paper's item-damage path nor a player break's drops or durability, so the tool cost is observed where
 * Content hands it to Paper ({@code LivingEntity#damageItemStack}); that Paper applies Unbreaking and
 * PlayerItemDamageEvent there, and what its own break charges and drops for bedrock, are live-Paper obligations.
 * A dig that never ends fails its test within the timeout.
 */
@org.junit.jupiter.api.Timeout(60)
final class ItemBedrockBreaksTest {
    private static final String TOOL = "theatron:bedrock_pick";
    private static final String PLAIN = "theatron:plain_pick";
    private static final String QUARRY = "theatron:quarry";

    private ServerMock server;
    private World world;
    private MainThread main;
    private final AtomicInteger openTasks = new AtomicInteger();
    private final AtomicInteger players = new AtomicInteger();
    private final List<Throwable> failures = new ArrayList<>();
    /** The causation frame of every uncancelled break, as a protection or drop plugin would see it. */
    private final List<Optional<AbilityCausation>> broken = new ArrayList<>();
    private final AtomicBoolean refuse = new AtomicBoolean();
    private final AtomicBoolean noDrops = new AtomicBoolean();
    private ActiveContentRuntime active;
    private ItemExtensionRuntime runtime;
    private WorldBlockOperationsRuntime blocks;
    /** A layer above the protected floor. */
    private int y;

    /** A player whose tool cost reaches Paper's item-damage path, which MockBukkit does not implement. */
    static final class Miner extends PlayerMock {
        final List<Integer> charged = new ArrayList<>();
        Miner(ServerMock server, String name) { super(server, name); }
        @Override public ItemStack damageItemStack(ItemStack stack, int amount) { charged.add(amount); return stack; }
    }

    @BeforeEach void setUp() throws Exception {
        server = MockBukkit.mock();
        world = server.addSimpleWorld("mine");
        var plugin = MockBukkit.createMockPlugin();
        for (int x = -1; x <= 1; x++) for (int z = -1; z <= 1; z++) world.loadChunk(x, z, true);
        y = world.getMinHeight() + 5;
        main = new MainThread() {
            @Override public void execute(Runnable task) { task.run(); }
            @Override public Registration later(long delay, Runnable task) {
                var scheduled = server.getScheduler().runTaskLater(plugin, task, delay); return scheduled::cancel;
            }
            @Override public Registration repeating(long delay, long period, Runnable task) {
                openTasks.incrementAndGet();
                var scheduled = server.getScheduler().runTaskTimer(plugin, task, delay, period);
                return () -> { scheduled.cancel(); openTasks.decrementAndGet(); };
            }
        };
        blocks = new WorldBlockOperationsRuntime(main, server::getPlayer, server::getWorld, server::isPrimaryThread, System::nanoTime,
            (block, tool) -> true, report -> {});
        active = new ActiveContentRuntime(StatefulContentFixture.paperItems(), plan(policy(List.of(), 1, 0, 1, 25)));
        runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, () -> (int) server.getScheduler().getCurrentTick(), failures::add);
        server.getPluginManager().registerEvents(runtime, plugin);
        server.getPluginManager().registerEvents(blocks, plugin);
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.HIGH) public void protect(BlockBreakEvent event) {
                if (refuse.get()) event.setCancelled(true);
                if (noDrops.get()) event.setDropItems(false);
            }
            @EventHandler(priority = EventPriority.MONITOR) public void observe(BlockBreakEvent event) {
                if (!event.isCancelled()) broken.add(AbilityCausation.current());
            }
        }, plugin);
        runtime.bindBedrockBreaks(blocks, main);
    }

    @AfterEach void tearDown() {
        runtime.close();
        blocks.close();
        MockBukkit.unmock();
        assertTrue(failures.isEmpty(), failures.toString());
    }

    /** Breaks enabled blocks after 40 ticks in "mine" only. */
    private static ContentPlan.BedrockBreakingCapability policy(List<String> regions, int floorLayers, int ceilingLayers,
                                                               double dropChance, int toolDamage) {
        return new ContentPlan.BedrockBreakingCapability(ContentMechanicRegistry.BEDROCK_BREAKING, Set.of("minecraft:bedrock"), 40,
            Set.of("mine"), Set.copyOf(regions), floorLayers, ceilingLayers, dropChance, toolDamage);
    }

    /** A pickaxe Item carrying {@code policy}, and one carrying nothing. */
    private static ContentPlan plan(ContentPlan.BedrockBreakingCapability policy) throws Exception {
        var base = ContentRuntimeFixture.plan().items().get("theatron:lightning_sword");
        var items = new LinkedHashMap<String, ContentPlan.ItemDefinition>();
        items.put(TOOL, new ContentPlan.ItemDefinition(TOOL, "minecraft:diamond_pickaxe", base.presentation(), List.of(), List.of(policy), List.of()));
        items.put(PLAIN, new ContentPlan.ItemDefinition(PLAIN, "minecraft:diamond_pickaxe", base.presentation(), List.of(), List.of(), List.of()));
        return new ContentPlan(ContentRuntimeFixture.PRESENTATION_HASH, items, Map.of());
    }

    private void republish(ContentPlan.BedrockBreakingCapability policy) throws Exception {
        runtime.replaceContent(plan(policy));
        runtime.afterPublication();
    }

    /** A survival player beside (x, y, z) holding {@code item}, or a vanilla diamond pickaxe when it is null. */
    private Miner miner(int x, int z, String item) {
        var miner = new Miner(server, "Miner" + players.incrementAndGet());
        server.addPlayer(miner);
        miner.teleport(new Location(world, x + 0.5, y + 1, z + 1.5));
        miner.getInventory().setItemInMainHand(item == null ? new ItemStack(Material.DIAMOND_PICKAXE) : active.createItem(item, 1));
        return miner;
    }

    private Block bedrock(int x, int atY, int z) {
        var block = world.getBlockAt(x, atY, z);
        block.setType(Material.BEDROCK);
        return block;
    }

    /** The client started digging: Paper's START_DESTROY_BLOCK. */
    private BlockDamageEvent dig(Player who, Block block) {
        var event = new BlockDamageEvent(who, block, BlockFace.UP, who.getInventory().getItemInMainHand(), false);
        server.getPluginManager().callEvent(event);
        return event;
    }

    /** The client stopped digging: Paper's ABORT_DESTROY_BLOCK. */
    private void abort(Player who, Block block) {
        server.getPluginManager().callEvent(new BlockDamageAbortEvent(who, block, who.getInventory().getItemInMainHand()));
    }

    private void ticks(int count) { server.getScheduler().performTicks(count); }

    private long bedrockDrops() {
        return world.getEntitiesByClass(org.bukkit.entity.Item.class).stream()
            .filter(item -> item.getItemStack().getType() == Material.BEDROCK).count();
    }

    @Test void aDigThatLastsItsBreakTimeBreaksBedrockThroughWorldAndPaysItsCostOnce() {
        var miner = miner(4, 4, TOOL);
        var block = bedrock(4, y, 4);
        var event = dig(miner, block);
        assertFalse(event.isCancelled());
        assertFalse(event.getInstaBreak(), "the dig event is only observed");
        assertTrue(runtime.diggingBedrock(miner.getUniqueId()));
        ticks(40);
        assertEquals(Material.BEDROCK, block.getType(), "World breaks it on the tick after the dig's time");
        assertTrue(miner.charged.isEmpty());
        ticks(1);
        assertEquals(Material.AIR, block.getType());
        assertEquals(List.of(25), miner.charged, "the configured cost, once, through Paper's item-damage path");
        assertEquals(1, broken.size(), "one real, uncancelled break");
        assertEquals(Optional.of(ItemBedrockBreaks.ABILITY), broken.get(0).orElseThrow().ability(), "generated in its own frame");
        assertEquals(1, bedrockDrops(), "a drop chance of one always drops");
        assertFalse(runtime.diggingBedrock(miner.getUniqueId()));
        ticks(2);
        assertEquals(0, openTasks.get(), "neither Content's nor World's task outlives the dig");
    }

    @Test void everyWayADigEndsLeavesTheBedrockAndChargesNothing() throws Exception {
        var republished = policy(List.of(), 1, 0, 1, 25);
        Map<String, Consumer<Miner>> endings = new LinkedHashMap<>();
        endings.put("abort", who -> abort(who, world.getBlockAt(who.getLocation().getBlockX(), y, who.getLocation().getBlockZ() - 1)));
        endings.put("a dig on another block", who -> dig(who, world.getBlockAt(who.getLocation().getBlockX(), y + 3, who.getLocation().getBlockZ())));
        endings.put("slot change", who -> server.getPluginManager().callEvent(new PlayerItemHeldEvent(who, 0, 1)));
        endings.put("hand swap", who -> server.getPluginManager().callEvent(new PlayerSwapHandItemsEvent(who,
            new ItemStack(Material.AIR), who.getInventory().getItemInMainHand())));
        endings.put("the Item leaves the hand", who -> who.getInventory().setItemInMainHand(new ItemStack(Material.STONE)));
        endings.put("logout", who -> runtime.onQuit(new PlayerQuitEvent(who, net.kyori.adventure.text.Component.empty())));
        endings.put("death", who -> runtime.onDeath(new org.bukkit.event.entity.EntityDeathEvent(who,
            org.bukkit.damage.DamageSource.builder(org.bukkit.damage.DamageType.GENERIC).build(), new ArrayList<>())));
        endings.put("world change", who -> runtime.onWorldChange(new PlayerChangedWorldEvent(who, who.getWorld())));
        endings.put("creative", who -> who.setGameMode(GameMode.CREATIVE));
        endings.put("out of reach", who -> who.teleport(who.getLocation().add(0, 0, 12)));
        endings.put("publication", who -> {
            try { republish(republished); } catch (Exception error) { throw new AssertionError(error); }
        });
        endings.put("provider loss", who -> runtime.bindBedrockBreaks(null, main));
        int x = 0;
        for (var ending : endings.entrySet()) {
            runtime.bindBedrockBreaks(blocks, main);
            x += 2;
            var who = miner(x, 4, TOOL);
            var block = bedrock(x, y, 4);
            dig(who, block);
            ticks(20);
            assertTrue(runtime.diggingBedrock(who.getUniqueId()), ending.getKey());
            ending.getValue().accept(who);
            ticks(1);
            assertFalse(runtime.diggingBedrock(who.getUniqueId()), ending.getKey());
            ticks(40);
            assertEquals(Material.BEDROCK, block.getType(), ending.getKey());
            assertTrue(who.charged.isEmpty(), ending.getKey());
        }
        assertTrue(broken.isEmpty());
        assertEquals(0, bedrockDrops());
        assertEquals(0, openTasks.get(), "no task outlives the digs");
    }

    @Test void anEndAfterWorldHasTheBreakStillStopsIt() throws Exception {
        var miner = miner(4, 4, TOOL);
        var block = bedrock(4, y, 4);
        dig(miner, block);
        ticks(40);
        assertTrue(runtime.diggingBedrock(miner.getUniqueId()), "World holds the break for the next tick");
        abort(miner, block);
        ticks(1);
        assertEquals(Material.BEDROCK, block.getType());
        dig(miner, block);
        ticks(40);
        republish(policy(List.of(), 1, 0, 1, 25));
        ticks(1);
        assertEquals(Material.BEDROCK, block.getType(), "a retired generation's dig breaks nothing");
        assertTrue(miner.charged.isEmpty());
        assertEquals(0, bedrockDrops());
        assertTrue(broken.isEmpty());
        assertEquals(0, openTasks.get());
    }

    @Test void disabledUnlessEnabledAndNothingElseAboutBreakingChanges() throws Exception {
        // A tool without the capability and a vanilla pickaxe dig bedrock for longer than any break time: nothing.
        var diggers = new ArrayList<Miner>();
        int x = 0;
        for (String item : Arrays.asList(PLAIN, null)) {
            x += 3;
            var digger = miner(x, 4, item);
            diggers.add(digger);
            dig(digger, bedrock(x, y, 4));
            assertFalse(runtime.diggingBedrock(digger.getUniqueId()));
        }
        ticks(1_300);
        assertEquals(Material.BEDROCK, world.getBlockAt(3, y, 4).getType());
        assertEquals(Material.BEDROCK, world.getBlockAt(6, y, 4).getType());
        assertEquals(0, openTasks.get(), "nothing polls for tools that enable nothing");
        assertTrue(diggers.stream().allMatch(digger -> digger.charged.isEmpty()));

        // The enabled tool on an ordinary block: the event is untouched, no dig starts, and its break stays Paper's own.
        var miner = miner(8, 8, TOOL);
        var stone = world.getBlockAt(8, y, 8);
        stone.setType(Material.STONE);
        var instant = new BlockDamageEvent(miner, stone, BlockFace.UP, miner.getInventory().getItemInMainHand(), true);
        server.getPluginManager().callEvent(instant);
        assertTrue(instant.getInstaBreak()); assertFalse(instant.isCancelled());
        var slow = dig(miner, stone);
        assertFalse(slow.getInstaBreak()); assertFalse(slow.isCancelled());
        assertFalse(runtime.diggingBedrock(miner.getUniqueId()));
        assertTrue(miner.breakBlock(stone));
        assertEquals(Material.AIR, stone.getType());
        assertTrue(miner.charged.isEmpty(), "an ordinary break costs nothing beyond Paper's own");

        // A creative player breaks bedrock natively; the capability never starts a dig for them.
        miner.setGameMode(GameMode.CREATIVE);
        dig(miner, bedrock(8, y, 9));
        assertFalse(runtime.diggingBedrock(miner.getUniqueId()));
        miner.setGameMode(GameMode.SURVIVAL);
        // A dig another plugin cancelled never starts one, and Paper is asked to skip cancelled digs.
        var cancelled = new BlockDamageEvent(miner, world.getBlockAt(8, y, 9), BlockFace.UP, miner.getInventory().getItemInMainHand(), false);
        cancelled.setCancelled(true);
        server.getPluginManager().callEvent(cancelled);
        assertFalse(runtime.diggingBedrock(miner.getUniqueId()));
        var start = ItemExtensionRuntime.class.getMethod("onBlockDamage", BlockDamageEvent.class).getAnnotation(EventHandler.class);
        assertTrue(start.ignoreCancelled());
        assertEquals(EventPriority.MONITOR, start.priority());
        assertEquals(EventPriority.MONITOR, ItemExtensionRuntime.class.getMethod("onBlockDamageAbort", BlockDamageAbortEvent.class)
            .getAnnotation(EventHandler.class).priority());
        ticks(60);
        assertEquals(Material.BEDROCK, world.getBlockAt(8, y, 9).getType());
        assertTrue(broken.stream().allMatch(Optional::isEmpty), "only the stone broke, natively");
    }

    @Test void worldsLayersAndRegionsBelongToTheItemAndFailClosed() throws Exception {
        // Another world is not one of the Item's.
        var other = server.addSimpleWorld("other");
        other.loadChunk(0, 0, true);
        var traveller = miner(4, 4, TOOL);
        traveller.teleport(new Location(other, 4.5, y + 1, 5.5));
        var foreign = other.getBlockAt(4, y, 4);
        foreign.setType(Material.BEDROCK);
        dig(traveller, foreign);
        assertFalse(runtime.diggingBedrock(traveller.getUniqueId()));

        // The world's lowest layer is protected by default; the one above is not.
        var floorMiner = miner(6, 6, TOOL);
        floorMiner.teleport(new Location(world, 6.5, world.getMinHeight() + 1, 7.5));
        dig(floorMiner, bedrock(6, world.getMinHeight(), 6));
        assertFalse(runtime.diggingBedrock(floorMiner.getUniqueId()));
        var above = bedrock(6, world.getMinHeight() + 1, 6);
        dig(floorMiner, above);
        assertTrue(runtime.diggingBedrock(floorMiner.getUniqueId()));
        abort(floorMiner, above);
        // The same rule over the overworld's floor and the nether's roof.
        var reference = policy(List.of(), 1, 0, 0, 0);
        assertTrue(ItemBedrockBreaks.protectedLayer(reference, -64, -64, 384));
        assertFalse(ItemBedrockBreaks.protectedLayer(reference, -63, -64, 384));
        assertFalse(ItemBedrockBreaks.protectedLayer(reference, 127, 0, 128), "the nether roof stays breakable, as in the reference");
        var roofed = policy(List.of(), 5, 5, 0, 0);
        for (int layer = 0; layer <= 4; layer++) assertTrue(ItemBedrockBreaks.protectedLayer(roofed, layer, 0, 128));
        for (int roof = 123; roof <= 127; roof++) assertTrue(ItemBedrockBreaks.protectedLayer(roofed, roof, 0, 128));
        assertFalse(ItemBedrockBreaks.protectedLayer(roofed, 5, 0, 128));
        assertFalse(ItemBedrockBreaks.protectedLayer(roofed, 122, 0, 128));
        assertFalse(ItemBedrockBreaks.protectedLayer(roofed, 128, 0, 128), "above the logical height is not the roof");
        assertFalse(ItemBedrockBreaks.protectedLayer(policy(List.of(), 0, 0, 0, 0), 0, 0, 128), "no protected layer at all");

        // Regions: without a reader nothing is inside one; a reader allows only where it says so; an unknown region
        // allows nothing, and the answer is asked again when the dig completes.
        republish(policy(List.of(QUARRY, "theatron:unknown"), 1, 0, 0, 25));
        var inside = miner(4, 4, TOOL);
        var quarried = bedrock(4, y, 4);
        dig(inside, quarried);
        assertFalse(runtime.diggingBedrock(inside.getUniqueId()), "no region reader, no region");
        var allowed = new AtomicBoolean(true);
        runtime.bindRegions((region, position) -> {
            if (!region.key().equals(QUARRY)) throw new IllegalArgumentException("unknown region");
            assertEquals(RegionReadContract.REGION_KIND, region.kind());
            return allowed.get() && position.x() >= 0;
        });
        var outside = miner(-4, 4, TOOL);
        dig(outside, bedrock(-4, y, 4));
        assertFalse(runtime.diggingBedrock(outside.getUniqueId()));
        dig(inside, quarried);
        assertTrue(runtime.diggingBedrock(inside.getUniqueId()));
        ticks(20);
        allowed.set(false);
        ticks(21);
        assertEquals(Material.BEDROCK, quarried.getType());
        assertFalse(runtime.diggingBedrock(inside.getUniqueId()));
        allowed.set(true);
        dig(inside, quarried);
        ticks(41);
        assertEquals(Material.AIR, quarried.getType());
        assertEquals(List.of(25), inside.charged);
    }

    @Test void aBreakWhoseDropsAListenerTurnedOffDropsNoBedrock() {
        noDrops.set(true);
        var miner = miner(4, 4, TOOL);
        var block = bedrock(4, y, 4);
        dig(miner, block);
        ticks(41);
        assertEquals(Material.AIR, block.getType(), "the break itself still happens");
        assertEquals(List.of(25), miner.charged, "and still pays its cost");
        assertEquals(0, bedrockDrops(), "a drop chance of one follows the break's drops");
    }

    @Test void protectionChargesNothingAndTheDropChanceIsExact() throws Exception {
        refuse.set(true);
        var miner = miner(4, 4, TOOL);
        var block = bedrock(4, y, 4);
        dig(miner, block);
        ticks(41);
        assertEquals(Material.BEDROCK, block.getType());
        assertTrue(miner.charged.isEmpty(), "a protected block costs nothing");
        assertEquals(0, bedrockDrops());
        assertFalse(runtime.diggingBedrock(miner.getUniqueId()), "a refused break ends the dig");

        refuse.set(false);
        republish(policy(List.of(), 1, 0, 0, 0));
        dig(miner, block);
        ticks(41);
        assertEquals(Material.AIR, block.getType());
        assertTrue(miner.charged.isEmpty(), "a tool cost of zero charges nothing");
        assertEquals(0, bedrockDrops(), "a drop chance of zero never drops");
        // The chance is an exact probability: a roll in [0, 1) below it, never rounded.
        assertFalse(ItemBedrockBreaks.drops(0, 0));
        assertTrue(ItemBedrockBreaks.drops(1, 0.999_999));
        assertTrue(ItemBedrockBreaks.drops(0.3, 0.299_999));
        assertFalse(ItemBedrockBreaks.drops(0.3, 0.3));
        assertTrue(ItemBedrockBreaks.drops(0.7, 0.5), "the reference's 1/(int)(1/0.7) would make this certain, not 0.7");
    }
}
