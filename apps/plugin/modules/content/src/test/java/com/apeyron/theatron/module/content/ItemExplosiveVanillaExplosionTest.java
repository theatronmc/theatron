package com.apeyron.theatron.module.content;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.bukkit.Bukkit;
import org.bukkit.ExplosionResult;
import org.bukkit.Location;
import org.bukkit.NamespacedKey;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Explosive;
import org.bukkit.entity.Zombie;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.entity.EntityExplodeEvent;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.entity.EntityDamageEvent.DamageCause;
import org.bukkit.event.entity.ExplosionPrimeEvent;
import org.bukkit.persistence.PersistentDataType;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.EntityMock;
import org.mockbukkit.mockbukkit.entity.LargeFireballMock;
import org.mockbukkit.mockbukkit.entity.WitherSkullMock;
import static org.junit.jupiter.api.Assertions.*;

/**
 * An Item explosive's own vanilla explosion never happens, whatever another plugin does before MONITOR:
 * the prime is cancelled at LOWEST and again at HIGHEST, and its explode event is cancelled with no blocks
 * at both. Another plugin here un-cancels both and adds a block at NORMAL and at HIGH; monitors only look.
 */
final class ItemExplosiveVanillaExplosionTest {
    private static final NamespacedKey EXPLOSIVE = NamespacedKey.fromString("theatron:item_explosive");

    private final List<Throwable> failures = new ArrayList<>();
    private final List<Boolean> primes = new ArrayList<>();
    private final List<String> blasts = new ArrayList<>();
    private ServerMock server;
    private World world;
    private ItemExtensionRuntime runtime;

    @BeforeEach void setUp() throws Exception {
        server = MockBukkit.mock();
        world = server.addSimpleWorld("blast");
        var plugin = MockBukkit.createMockPlugin();
        var active = new ActiveContentRuntime(StatefulContentFixture.paperItems(), ContentRuntimeFixture.plan());
        runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, () -> 0, failures::add);
        server.getPluginManager().registerEvents(runtime, plugin);
        Block extra = world.getBlockAt(1, 63, 0);
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.NORMAL) public void primeAtNormal(ExplosionPrimeEvent event) { event.setCancelled(false); }
            @EventHandler(priority = EventPriority.HIGH) public void primeAtHigh(ExplosionPrimeEvent event) { event.setCancelled(false); }
            @EventHandler(priority = EventPriority.NORMAL) public void blastAtNormal(EntityExplodeEvent event) {
                event.setCancelled(false); event.blockList().add(extra);
            }
            @EventHandler(priority = EventPriority.HIGH) public void blastAtHigh(EntityExplodeEvent event) {
                event.setCancelled(false); event.blockList().add(extra);
            }
            @EventHandler(priority = EventPriority.NORMAL) public void hurtAtNormal(EntityDamageByEntityEvent event) { event.setCancelled(false); }
            @EventHandler(priority = EventPriority.HIGH) public void hurtAtHigh(EntityDamageByEntityEvent event) { event.setCancelled(false); }
            @EventHandler(priority = EventPriority.MONITOR) public void primeSeen(ExplosionPrimeEvent event) { primes.add(event.isCancelled()); }
            @EventHandler(priority = EventPriority.MONITOR) public void blastSeen(EntityExplodeEvent event) {
                blasts.add(event.isCancelled() + ":" + event.blockList().size());
            }
        }, plugin);
    }

    @AfterEach void tearDown() {
        if (runtime != null) runtime.close();
        MockBukkit.unmock();
        assertTrue(failures.isEmpty(), failures.toString());
    }

    @Test void ourProjectilesPrimeAndBlastStayCancelledAndEmptyWhateverRunsBeforeMonitor() {
        for (var projectile : List.<EntityMock>of(new LargeFireballMock(server, UUID.randomUUID()), new WitherSkullMock(server, UUID.randomUUID()))) {
            place(projectile).getPersistentDataContainer().set(EXPLOSIVE, PersistentDataType.STRING, "epoch");
            var prime = new ExplosionPrimeEvent((Explosive) projectile);
            server.getPluginManager().callEvent(prime);
            assertTrue(prime.isCancelled(), projectile.getType() + ": un-cancelled at NORMAL and HIGH, cancelled again at HIGHEST");
            var blast = blast(projectile);
            server.getPluginManager().callEvent(blast);
            assertTrue(blast.isCancelled(), projectile.getType().toString());
            assertTrue(blast.blockList().isEmpty(), projectile.getType() + ": blocks added at NORMAL and HIGH are cleared at HIGHEST");
        }
        assertEquals(List.of(true, true), primes, "monitors see every prime cancelled");
        assertEquals(List.of("true:0", "true:0"), blasts, "monitors see every blast cancelled with no blocks");
    }

    @Test void unmarkedProjectilesAndOtherExplosionsAreLeftAlone() {
        var fireball = place(new LargeFireballMock(server, UUID.randomUUID()));
        var prime = new ExplosionPrimeEvent(fireball);
        server.getPluginManager().callEvent(prime);
        assertFalse(prime.isCancelled());
        var blast = blast(fireball);
        server.getPluginManager().callEvent(blast);
        assertFalse(blast.isCancelled()); assertEquals(3, blast.blockList().size(), "its own block and the two another plugin added");
        // Only projectiles are ours: another entity's explosion stays as it is, even carrying the marker.
        Zombie other = world.spawn(new Location(world, 0.5, 64, 0.5), Zombie.class);
        other.getPersistentDataContainer().set(EXPLOSIVE, PersistentDataType.STRING, "epoch");
        var otherBlast = blast(other);
        server.getPluginManager().callEvent(otherBlast);
        assertFalse(otherBlast.isCancelled()); assertEquals(3, otherBlast.blockList().size());
    }

    @Test void ourProjectilesVanillaHitStaysCancelledWhateverRunsBeforeMonitor() throws Exception {
        Zombie target = world.spawn(new Location(world, 2.5, 64, 0.5), Zombie.class);
        for (var projectile : List.<EntityMock>of(new LargeFireballMock(server, UUID.randomUUID()), new WitherSkullMock(server, UUID.randomUUID()))) {
            place(projectile).getPersistentDataContainer().set(EXPLOSIVE, PersistentDataType.STRING, "epoch");
            var hurt = new EntityDamageByEntityEvent(projectile, target, DamageCause.PROJECTILE, 5);
            server.getPluginManager().callEvent(hurt);
            assertTrue(hurt.isCancelled(), projectile.getType() + ": un-cancelled at NORMAL and HIGH, cancelled again at HIGHEST");
        }
        var unmarked = place(new LargeFireballMock(server, UUID.randomUUID()));
        var hurt = new EntityDamageByEntityEvent(unmarked, target, DamageCause.PROJECTILE, 5);
        server.getPluginManager().callEvent(hurt);
        assertFalse(hurt.isCancelled(), "another projectile's hit is not ours to cancel");
        for (var name : Map.of("onExplosiveHurt", EventPriority.LOWEST, "onExplosiveHurtReasserted", EventPriority.HIGHEST).entrySet()) {
            var handler = ItemExtensionRuntime.class.getMethod(name.getKey(), EntityDamageByEntityEvent.class).getAnnotation(EventHandler.class);
            assertEquals(name.getValue(), handler.priority(), name.getKey());
            assertFalse(handler.ignoreCancelled(), name.getKey());
        }
    }

    @Test void theHandlersRunAtLowestAndHighestAndNoneChangesAnythingAtMonitor() {
        var expected = Map.of("onExplosivePrime", EventPriority.LOWEST, "onExplosivePrimeReasserted", EventPriority.HIGHEST,
            "onExplosiveBlast", EventPriority.LOWEST, "onExplosiveBlastReasserted", EventPriority.HIGHEST);
        var found = new HashSet<String>();
        for (var method : ItemExtensionRuntime.class.getMethods()) {
            var handler = method.getAnnotation(EventHandler.class);
            if (handler == null || method.getParameterCount() != 1) continue;
            var type = method.getParameterTypes()[0];
            if (type != ExplosionPrimeEvent.class && type != EntityExplodeEvent.class) continue;
            assertEquals(expected.get(method.getName()), handler.priority(), method.getName());
            // A handler that ignored cancelled events would miss exactly the event it must cancel again.
            assertFalse(handler.ignoreCancelled(), method.getName());
            found.add(method.getName());
        }
        assertEquals(expected.keySet(), found);
    }

    private <T extends EntityMock> T place(T entity) {
        entity.setLocation(new Location(world, 0.5, 64, 0.5));
        server.registerEntity(entity);
        return entity;
    }

    private EntityExplodeEvent blast(Entity entity) {
        return new EntityExplodeEvent(entity, new Location(world, 0.5, 64, 0.5), new ArrayList<>(List.of(world.getBlockAt(0, 63, 0))),
            1f, ExplosionResult.DESTROY);
    }
}
