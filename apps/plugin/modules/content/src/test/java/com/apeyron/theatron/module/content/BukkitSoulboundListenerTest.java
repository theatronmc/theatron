package com.apeyron.theatron.module.content;

import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.block.BlockFace;
import org.bukkit.event.EventHandler;
import org.bukkit.event.block.Action;
import org.bukkit.event.entity.PlayerDeathEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.persistence.PersistentDataType;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.entity.PlayerMock;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Soulbound through Paper's native keep list.
 *
 * <p>Boundary: MockBukkit never runs the server's death and respawn loop, so these cases prove what
 * this listener decides — which stacks move to the keep list, drawn how often — not that Paper then
 * keeps them through respawn, disconnect and restart. That is a live-Paper obligation.
 */
final class BukkitSoulboundListenerTest {
    private static final NamespacedKey BACKPACK_ID = new NamespacedKey("theatron", "backpack_id");
    private static final NamespacedKey BACKPACK_TOKEN = new NamespacedKey("theatron", "backpack_revision");

    @BeforeAll static void startServer() { MockBukkit.mock(); }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    @Test
    void aRetainedStackMovesFromTheDropsToTheNativeKeepListAsTheSameObject() throws Exception {
        ContentPlan plan = soulboundPlan(0);
        ContentItemFactory items = StatefulContentFixture.items();
        ItemStack bound = items.create(plan.items().get("theatron:bound"), 1);
        ItemStack ordinary = new ItemStack(Material.DIRT, 3);
        PlayerDeathEvent death = death(MockBukkit.getMock().addPlayer(), bound, ordinary);

        new BukkitSoulboundListener(plan, items, () -> 0.0).onDeath(death);

        assertFalse(death.getDrops().contains(bound), "a retained item is not dropped");
        assertSame(bound, death.getItemsToKeep().get(0),
            "the drop stack itself moves, so any stamp applied earlier in the death survives");
        assertTrue(death.getDrops().contains(ordinary), "an ordinary item still drops");
    }

    @Test
    void theLossChanceEndpointsAndItsStrictBoundaryBehaveExactly() throws Exception {
        ContentItemFactory items = StatefulContentFixture.items();
        PlayerMock player = MockBukkit.getMock().addPlayer();

        assertTrue(kept(soulboundPlan(0), items, player, 0.0), "a loss chance of 0 always keeps");
        assertFalse(kept(soulboundPlan(1), items, player, 0.9999999), "a loss chance of 1 always loses");
        assertFalse(kept(soulboundPlan(0.5), items, player, 0.4999), "a draw below the chance loses");
        assertTrue(kept(soulboundPlan(0.5), items, player, 0.5), "a draw at the chance keeps: strictly below loses");
    }

    @Test
    void keepInventoryKeepsNativeHandlingAndNothingIsAddedOnTop() throws Exception {
        ContentPlan plan = soulboundPlan(0);
        ContentItemFactory items = StatefulContentFixture.items();
        ItemStack bound = items.create(plan.items().get("theatron:bound"), 1);
        PlayerDeathEvent death = death(MockBukkit.getMock().addPlayer(), bound);
        death.setKeepInventory(true);
        AtomicInteger draws = new AtomicInteger();

        new BukkitSoulboundListener(plan, items, () -> { draws.incrementAndGet(); return 0.0; }).onDeath(death);

        assertTrue(death.getItemsToKeep().isEmpty(), "keepInventory already keeps it; adding would duplicate");
        assertEquals(0, draws.get(), "and nothing is drawn for a death that keeps everything");
    }

    @Test
    void eachStackIsDrawnOnceAndASecondDeliveryNeitherRedrawsNorDuplicates() throws Exception {
        ContentPlan plan = soulboundPlan(0.5);
        ContentItemFactory items = StatefulContentFixture.items();
        ItemStack first = items.create(plan.items().get("theatron:bound"), 1);
        ItemStack second = items.create(plan.items().get("theatron:bound"), 1);
        PlayerDeathEvent death = death(MockBukkit.getMock().addPlayer(), first, second);
        double[] draws = {0.1, 0.9};
        AtomicInteger calls = new AtomicInteger();
        BukkitSoulboundListener listener =
            new BukkitSoulboundListener(plan, items, () -> draws[calls.getAndIncrement() % draws.length]);

        listener.onDeath(death);
        assertEquals(2, calls.get(), "one draw per stack, as the reference does");
        assertTrue(death.getDrops().contains(first), "the first draw fell below the chance and lost it");
        assertEquals(List.of(second), death.getItemsToKeep());

        listener.onDeath(death);
        assertEquals(3, calls.get(), "only the still-dropped stack can be drawn again");
        assertEquals(1, death.getItemsToKeep().stream().filter(stack -> stack == second).count(),
            "a stack already kept is never kept twice");
    }

    @Test
    void aBackpackKeepsTheStampItsDrainAppliedWhenSoulboundMovesIt() throws Exception {
        ContentPlan plan = backpackPlan();
        ContentItemFactory items = StatefulContentFixture.items();
        StatefulContentFixture.MemoryBackpackStore store = new StatefulContentFixture.MemoryBackpackStore();
        BukkitBackpackMechanicListener backpacks =
            new BukkitBackpackMechanicListener(plan, items, store, new ContentContainerSessions(),
                StatefulContentFixture.IMMEDIATE);
        PlayerMock player = MockBukkit.getMock().addPlayer();
        player.getInventory().setItemInOffHand(items.create(plan.items().get("theatron:bound"), 1));
        backpacks.onOpen(new PlayerInteractEvent(player, Action.RIGHT_CLICK_AIR,
            player.getInventory().getItemInOffHand(), null, BlockFace.SELF, EquipmentSlot.OFF_HAND));
        player.getOpenInventory().getTopInventory().setItem(0, new ItemStack(Material.DIAMOND, 2));
        ItemStack dropped = player.getInventory().getItemInOffHand().clone();
        PlayerDeathEvent death = death(player, dropped);

        backpacks.onDeath(death);                                        // LOWEST: drain and stamp
        new BukkitSoulboundListener(plan, items, () -> 0.0).onDeath(death); // HIGHEST: keep

        ItemStack kept = death.getItemsToKeep().get(0);
        UUID id = UUID.fromString(kept.getItemMeta().getPersistentDataContainer()
            .get(BACKPACK_ID, PersistentDataType.STRING));
        assertEquals(store.load(id).revision(),
            kept.getItemMeta().getPersistentDataContainer().get(BACKPACK_TOKEN, PersistentDataType.LONG),
            "the kept backpack still carries its closing revision, so it will not look like a copy");
        assertEquals(2, store.load(id).contents()[0].getAmount(),
            "and its contents, which live in the store, follow it");
    }

    @Test
    void theHandlerRespectsACancelledDeath() throws Exception {
        EventHandler handler = BukkitSoulboundListener.class
            .getMethod("onDeath", PlayerDeathEvent.class).getAnnotation(EventHandler.class);
        assertTrue(handler.ignoreCancelled(), "a death another plugin cancelled must not move items");
    }

    @Test
    void aLossChanceOutsideAProbabilityCannotBeConstructed() {
        for (double invalid : new double[] {-0.1, 1.0001, 50, Double.NaN, Double.POSITIVE_INFINITY}) {
            assertThrows(IllegalArgumentException.class,
                () -> new ContentPlan.SoulboundCapability("theatron:soulbound", invalid));
        }
    }

    private static boolean kept(ContentPlan plan, ContentItemFactory items, PlayerMock player, double draw) {
        ItemStack bound = items.create(plan.items().get("theatron:bound"), 1);
        PlayerDeathEvent death = death(player, bound);
        new BukkitSoulboundListener(plan, items, () -> draw).onDeath(death);
        return death.getItemsToKeep().contains(bound);
    }

    private static PlayerDeathEvent death(PlayerMock player, ItemStack... drops) {
        return new PlayerDeathEvent(player, null, new ArrayList<>(List.of(drops)), 0, (String) null);
    }

    private static ContentPlan soulboundPlan(double loseChance) throws Exception {
        return planWith(List.of(new ContentPlan.SoulboundCapability("theatron:soulbound", loseChance)));
    }

    private static ContentPlan backpackPlan() throws Exception {
        return planWith(List.of(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 1),
            new ContentPlan.SoulboundCapability("theatron:soulbound", 0)));
    }

    private static ContentPlan planWith(List<ContentPlan.CapabilityDefinition> capabilities) throws Exception {
        ContentPlan.Presentation presentation = ContentRuntimeFixture.plan()
            .items().get("theatron:lightning_sword").presentation();
        ContentPlan.ItemDefinition item = new ContentPlan.ItemDefinition(
            "theatron:bound", "minecraft:paper", presentation, List.of(), capabilities, List.of());
        return new ContentPlan(ContentRuntimeFixture.PRESENTATION_HASH, Map.of(item.key(), item), Map.of());
    }
}
