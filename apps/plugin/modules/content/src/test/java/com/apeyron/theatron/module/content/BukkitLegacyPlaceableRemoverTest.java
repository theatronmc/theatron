package com.apeyron.theatron.module.content;

import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.NamespacedKey;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Interaction;
import org.bukkit.entity.Item;
import org.bukkit.entity.ItemDisplay;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.entity.EntityDamageEvent;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Sprint 134 Ticket 12: display placeables left in worlds by the retired {@code theatron:placeable} are neither deleted nor claimed
 * as custom blocks, and leave the world only when a player punches one: both of its entities go, and its Item drops only while
 * the active plan still defines it. Retired version 1 display furniture's entities and display entities without Content's
 * placement tags are never touched.
 */
final class BukkitLegacyPlaceableRemoverTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final NamespacedKey FURNITURE_KEY = LegacyDisplayFixture.FURNITURE_KEY;

    private ServerMock server;
    private WorldMock world;
    private ContentItemFactory items;

    @BeforeEach void startServer() {
        server = MockBukkit.mock();
        world = server.addSimpleWorld("placeables");
        items = StatefulContentFixture.items();
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    void punchingEitherEntityOfADisplayPlaceableRemovesBothAndDropsItsItemWhileItsDefinitionResolves() throws Exception {
        ContentPlan plan = ContentRuntimeFixture.plan();
        ActiveContentRuntime active = new ActiveContentRuntime(items, plan);
        BukkitLegacyPlaceableRemover remover = new BukkitLegacyPlaceableRemover(active, items);
        PlayerMock player = server.addPlayer();
        player.setGameMode(GameMode.SURVIVAL);

        List<Entity> first = stage(plan, BukkitLegacyPlaceableRemover.CONTENT_KEY, 0, 0);
        EntityDamageByEntityEvent punch = punch(player, hitbox(first));
        remover.onPunch(punch);
        verify(punch, never()).setCancelled(true);
        assertTrue(first.stream().allMatch(Entity::isDead), "the display and its hitbox go together");
        List<Item> dropped = new ArrayList<>(world.getEntitiesByClass(Item.class));
        assertEquals(1, dropped.size(), "one of its Item");
        assertEquals(KEY, items.itemKey(dropped.get(0).getItemStack()));

        // Its display entity is punchable too (the hitbox is what a client usually hits).
        List<Entity> second = stage(plan, BukkitLegacyPlaceableRemover.CONTENT_KEY, 4, 4);
        remover.onPunch(punch(player, display(second)));
        assertTrue(second.stream().allMatch(Entity::isDead));
        assertEquals(2, world.getEntitiesByClass(Item.class).size());
        active.close();
    }

    @Test
    void creativeDropsNothingAndADefinitionTheActivePlanNoLongerHoldsDropsNothing() throws Exception {
        ContentPlan plan = ContentRuntimeFixture.plan();
        ActiveContentRuntime active = new ActiveContentRuntime(items, plan);
        BukkitLegacyPlaceableRemover remover = new BukkitLegacyPlaceableRemover(active, items);
        PlayerMock creative = server.addPlayer();
        creative.setGameMode(GameMode.CREATIVE);
        List<Entity> placed = stage(plan, BukkitLegacyPlaceableRemover.CONTENT_KEY, 0, 0);
        remover.onPunch(punch(creative, hitbox(placed)));
        assertTrue(placed.stream().allMatch(Entity::isDead));
        assertTrue(world.getEntitiesByClass(Item.class).isEmpty());

        active.activate(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH));
        PlayerMock survivor = server.addPlayer();
        survivor.setGameMode(GameMode.SURVIVAL);
        List<Entity> orphan = stage(plan, BukkitLegacyPlaceableRemover.CONTENT_KEY, 4, 4);
        remover.onPunch(punch(survivor, hitbox(orphan)));
        assertTrue(orphan.stream().allMatch(Entity::isDead), "removed all the same");
        assertTrue(world.getEntitiesByClass(Item.class).isEmpty(), "an unresolved definition drops nothing");
        active.close();
    }

    @Test
    void onlyContentsPlaceableEntitiesArePunchedAwayAndAnEarlierCancellationDecides() throws Exception {
        ContentPlan plan = ContentRuntimeFixture.plan();
        ActiveContentRuntime active = new ActiveContentRuntime(items, plan);
        BukkitLegacyPlaceableRemover remover = new BukkitLegacyPlaceableRemover(active, items);
        PlayerMock player = server.addPlayer();

        // Retired version 1 display furniture's entities carry their own content key: nobody's, untouched here.
        List<Entity> furniture = stage(plan, FURNITURE_KEY, 0, 0);
        EntityDamageByEntityEvent furniturePunch = punch(player, hitbox(furniture));
        remover.onPunch(furniturePunch);
        verify(furniturePunch, never()).setCancelled(true);
        assertTrue(furniture.stream().noneMatch(Entity::isDead));

        // A display entity without Content's placement tags is nobody's placeable.
        ItemDisplay unrelated = world.spawn(new Location(world, 8.5, 64.5, 8.5), ItemDisplay.class);
        EntityDamageByEntityEvent unrelatedPunch = punch(player, unrelated);
        remover.onPunch(unrelatedPunch);
        verify(unrelatedPunch, never()).setCancelled(true);
        assertFalse(unrelated.isDead());

        // A protection plugin cancelled the attack first, or no player struck it: nothing is removed.
        List<Entity> placeable = stage(plan, BukkitLegacyPlaceableRemover.CONTENT_KEY, 12, 12);
        EntityDamageByEntityEvent protectedPunch = punch(player, hitbox(placeable));
        when(protectedPunch.isCancelled()).thenReturn(true);
        remover.onPunch(protectedPunch);
        remover.onPunch(punch(world.spawn(new Location(world, 12.5, 66, 12.5), ItemDisplay.class), hitbox(placeable)));
        assertTrue(placeable.stream().noneMatch(Entity::isDead));
        assertTrue(world.getEntitiesByClass(Item.class).isEmpty());
        active.close();
    }

    @Test
    void theRemoverOnlyRemovesNeverPlacesAndObservesTheFinalDecision() throws Exception {
        List<Method> handlers = new ArrayList<>();
        for (Method method : BukkitLegacyPlaceableRemover.class.getDeclaredMethods()) {
            if (method.getAnnotation(EventHandler.class) != null) handlers.add(method);
        }
        assertEquals(1, handlers.size(), "one handler, and none that places");
        Method handler = handlers.get(0);
        assertEquals(List.of(EntityDamageByEntityEvent.class), List.of(handler.getParameterTypes()));
        EventHandler annotation = handler.getAnnotation(EventHandler.class);
        assertEquals(EventPriority.MONITOR, annotation.priority());
        // MockBukkit never honours ignoreCancelled, so the handler also checks it itself (the protected punch above).
        assertTrue(annotation.ignoreCancelled());
    }

    /**
     * Closing review (Spec 2): a real punch through the plugin manager. A protection plugin denying the attack at {@code HIGHEST}
     * keeps the placeable and drops nothing; without it the placeable goes, and the event is left exactly as protection decided it.
     */
    @Test
    void aProtectionPluginDenyingThePunchAtHighestKeepsThePlaceable() throws Exception {
        ContentPlan plan = ContentRuntimeFixture.plan();
        ActiveContentRuntime active = new ActiveContentRuntime(items, plan);
        org.bukkit.plugin.Plugin plugin = MockBukkit.createMockPlugin("TheatronLegacyPlaceables");
        server.getPluginManager().registerEvents(new BukkitLegacyPlaceableRemover(active, items), plugin);
        PlayerMock player = server.addPlayer();
        player.setGameMode(GameMode.SURVIVAL);
        List<Boolean> seenLast = new ArrayList<>();
        org.bukkit.event.Listener protection = new org.bukkit.event.Listener() {
            @EventHandler(priority = EventPriority.HIGHEST) public void deny(EntityDamageByEntityEvent event) { event.setCancelled(true); }
        };
        server.getPluginManager().registerEvents(protection, plugin);
        org.bukkit.event.Listener observer = new org.bukkit.event.Listener() {
            @EventHandler(priority = EventPriority.MONITOR) public void see(EntityDamageByEntityEvent event) { seenLast.add(event.isCancelled()); }
        };
        server.getPluginManager().registerEvents(observer, plugin);

        List<Entity> kept = stage(plan, BukkitLegacyPlaceableRemover.CONTENT_KEY, 0, 0);
        EntityDamageByEntityEvent denied = new EntityDamageByEntityEvent(player, hitbox(kept), EntityDamageEvent.DamageCause.ENTITY_ATTACK, 1);
        server.getPluginManager().callEvent(denied);
        assertTrue(denied.isCancelled(), "protection's decision stands");
        assertTrue(kept.stream().noneMatch(Entity::isDead), "protection denied the attack: the placeable stays");
        assertTrue(world.getEntitiesByClass(Item.class).isEmpty(), "and nothing drops");

        org.bukkit.event.HandlerList.unregisterAll(protection);
        List<Entity> punched = stage(plan, BukkitLegacyPlaceableRemover.CONTENT_KEY, 4, 4);
        EntityDamageByEntityEvent allowed = new EntityDamageByEntityEvent(player, display(punched), EntityDamageEvent.DamageCause.ENTITY_ATTACK, 1);
        server.getPluginManager().callEvent(allowed);
        assertFalse(allowed.isCancelled(), "the remover observes the punch; it never cancels it");
        assertTrue(punched.stream().allMatch(Entity::isDead));
        assertEquals(1, world.getEntitiesByClass(Item.class).size());
        assertEquals(List.of(true, false), seenLast, "the last observer sees each punch as protection decided it");
        active.close();
    }

    @Test
    void aPlaceableOccupiesOnlyItsOwnCell() throws Exception {
        ContentPlan plan = ContentRuntimeFixture.plan();
        stage(plan, BukkitLegacyPlaceableRemover.CONTENT_KEY, 4, 4);
        stage(plan, FURNITURE_KEY, 6, 6);
        world.spawn(new Location(world, 8.5, 64.5, 8.5), ItemDisplay.class);
        assertTrue(BukkitLegacyPlaceableRemover.occupies(world.getBlockAt(4, 64, 4)));
        assertFalse(BukkitLegacyPlaceableRemover.occupies(world.getBlockAt(4, 65, 4)), "its hitbox reaches up, its cell does not");
        assertFalse(BukkitLegacyPlaceableRemover.occupies(world.getBlockAt(6, 64, 6)), "furniture is not a placeable");
        assertFalse(BukkitLegacyPlaceableRemover.occupies(world.getBlockAt(8, 64, 8)), "an untagged display is nothing of Content's");
    }

    /** A placement as the retired listener left it at the centre of cell ({@code x}, 64, {@code z}): its display, then its hitbox. */
    private List<Entity> stage(ContentPlan plan, NamespacedKey key, int x, int z) {
        Location centre = new Location(world, x + .5, 64.5, z + .5);
        ItemStack shown = items.create(plan.items().get(KEY), 1);
        LegacyDisplayFixture.stage(centre, shown, key, KEY);
        List<Entity> entities = new ArrayList<>();
        for (Entity entity : world.getNearbyEntities(centre, .5, .5, .5)) {
            if (BukkitPlacedDisplay.placement(entity, key) != null) entities.add(entity);
        }
        assertEquals(2, entities.size());
        return entities;
    }

    private static Entity hitbox(List<Entity> placement) {
        return placement.stream().filter(Interaction.class::isInstance).findFirst().orElseThrow();
    }

    private static Entity display(List<Entity> placement) {
        return placement.stream().filter(ItemDisplay.class::isInstance).findFirst().orElseThrow();
    }

    private static EntityDamageByEntityEvent punch(Entity damager, Entity struck) {
        EntityDamageByEntityEvent event = mock(EntityDamageByEntityEvent.class);
        when(event.getDamager()).thenReturn(damager);
        when(event.getEntity()).thenReturn(struck);
        return event;
    }
}
