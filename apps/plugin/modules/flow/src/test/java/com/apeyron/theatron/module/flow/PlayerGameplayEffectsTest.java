package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.content.ContentProvider;
import com.apeyron.theatron.api.player.PlayerEffectsContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.WorldPoint;
import com.apeyron.theatron.api.world.WorldPointRuntime;
import net.kyori.adventure.text.Component;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.entity.Player;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.*;
import org.mockbukkit.mockbukkit.MockBukkit;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

final class PlayerGameplayEffectsTest {
    @BeforeAll static void start() { MockBukkit.mock(); }
    @AfterAll static void stop() { MockBukkit.unmock(); }
    private static PlayerEffectsContract.Result submit(PlayerEffectsRuntime runtime, PlayerEffectsContract.Request request) {
        return runtime.submit(request).getCompletion().toCompletableFuture().join();
    }
    @Test void textHealthVelocityAndEveryProjectileReachOnlyTheirAttributedPlayer() {
        Player player = mock(Player.class); when(player.isOnline()).thenReturn(true);
        when(player.getHealth()).thenReturn(15d); when(player.getMaxHealth()).thenReturn(20d);
        UUID id = UUID.randomUUID();
        var runtime = new PlayerEffectsRuntime(who -> who.equals(id) ? player : null, () -> null, () -> true, () -> null);
        assertEquals(PlayerEffectsContract.Result.APPLIED, submit(runtime, new PlayerEffectsContract.ActionBar(id, "<red>Literal text</red>")));
        verify(player).sendActionBar(Component.text("<red>Literal text</red>"));
        assertEquals(PlayerEffectsContract.Result.APPLIED, submit(runtime, new PlayerEffectsContract.Title(id, "Chapter", "Begins")));
        verify(player).showTitle(net.kyori.adventure.title.Title.title(Component.text("Chapter"), Component.text("Begins")));
        assertEquals(PlayerEffectsContract.Result.APPLIED, submit(runtime, new PlayerEffectsContract.Health(id, PlayerEffectsContract.HealthOperation.DAMAGE, 2.5)));
        verify(player).damage(2.5);
        assertEquals(PlayerEffectsContract.Result.APPLIED, submit(runtime, new PlayerEffectsContract.Velocity(id, -1, .4, 2)));
        verify(player).setVelocity(new org.bukkit.util.Vector(-1, .4, 2));
        for (var kind : PlayerEffectsContract.ProjectileKind.values())
            assertEquals(PlayerEffectsContract.Result.APPLIED, submit(runtime, new PlayerEffectsContract.Projectile(id, kind)));
        verify(player).launchProjectile(org.bukkit.entity.Arrow.class); verify(player).launchProjectile(org.bukkit.entity.Egg.class);
        verify(player).launchProjectile(org.bukkit.entity.EnderPearl.class); verify(player).launchProjectile(org.bukkit.entity.Snowball.class);
        assertEquals(PlayerEffectsContract.Result.REJECTED, submit(runtime, new PlayerEffectsContract.Health(UUID.randomUUID(), PlayerEffectsContract.HealthOperation.DAMAGE, 1)));
        assertThrows(IllegalArgumentException.class, () -> new PlayerEffectsContract.Health(id, PlayerEffectsContract.HealthOperation.HEAL, Double.NaN));
        assertThrows(IllegalArgumentException.class, () -> new PlayerEffectsContract.Velocity(id, 101, 0, 0));
        assertThrows(IllegalArgumentException.class, () -> new PlayerEffectsContract.ActionBar(id, "x".repeat(4097)));
        runtime.close();
    }
    @Test void itemRemovalIsAtomicAcrossSlotsAndRespectsCustomContentIdentity() {
        Player player = mock(Player.class); var inventory = mock(org.bukkit.inventory.PlayerInventory.class);
        UUID playerId = UUID.randomUUID(); when(player.getUniqueId()).thenReturn(playerId); when(player.isOnline()).thenReturn(true); when(player.getInventory()).thenReturn(inventory);
        var storage = new java.util.concurrent.atomic.AtomicReference<>(new ItemStack[] { new ItemStack(Material.DIAMOND, 2), new ItemStack(Material.DIAMOND, 4), null });
        when(inventory.getStorageContents()).thenAnswer(call -> storage.get().clone());
        when(inventory.getItem(anyInt())).thenAnswer(call -> storage.get()[(Integer) call.getArgument(0)]);
        doAnswer(call -> { storage.set(((ItemStack[]) call.getArgument(0)).clone()); return null; }).when(inventory).setStorageContents(any(ItemStack[].class));
        var runtime = new PlayerEffectsRuntime(who -> player, () -> null, () -> true, () -> null);
        UUID id = player.getUniqueId();
        assertEquals(PlayerEffectsContract.Result.REJECTED, submit(runtime, new PlayerEffectsContract.TakeItem(id, "minecraft:diamond", 7)));
        assertEquals(2, inventory.getItem(0).getAmount()); assertEquals(4, inventory.getItem(1).getAmount());
        verify(inventory, never()).setStorageContents(any(ItemStack[].class));
        assertEquals(PlayerEffectsContract.Result.APPLIED, submit(runtime, new PlayerEffectsContract.TakeItem(id, "minecraft:diamond", 5)));
        assertNull(inventory.getItem(0)); assertEquals(1, inventory.getItem(1).getAmount());
        storage.get()[2] = new ItemStack(Material.EMERALD, 4);
        var provider = mock(ContentProvider.class); when(provider.itemKeys()).thenReturn(Set.of("custom:token"));
        when(provider.itemKey(any())).thenAnswer(call -> ((ItemStack) call.getArgument(0)).getType() == Material.EMERALD ? "custom:token" : null);
        var custom = new PlayerEffectsRuntime(who -> player, () -> provider, () -> true, () -> null);
        assertEquals(PlayerEffectsContract.Result.APPLIED, submit(custom, new PlayerEffectsContract.TakeItem(id, "custom:token", 3)));
        assertEquals(1, inventory.getItem(1).getAmount()); assertEquals(1, inventory.getItem(2).getAmount());
        assertEquals(PlayerEffectsContract.Result.REJECTED, submit(custom, new PlayerEffectsContract.TakeItem(id, "custom:unknown", 1)));
        assertEquals(1, inventory.getItem(2).getAmount()); runtime.close(); custom.close();
    }

    @Test void healingPreservesBinary64AdditionAndUsesCurrentMaximumWithoutAffectingOtherPlayers() {
        var player = MockBukkit.getMock().addPlayer();
        var other = MockBukkit.getMock().addPlayer();
        player.setHealth(4);
        try (var runtime = new PlayerEffectsRuntime(org.bukkit.Bukkit::getPlayer, () -> null, () -> true, () -> null)) {
            var id = player.getUniqueId();
            assertEquals(PlayerEffectsContract.Result.APPLIED, submit(runtime,
                new PlayerEffectsContract.Health(id, PlayerEffectsContract.HealthOperation.HEAL, 0.123456789123)));
            assertEquals(4.123456789123, player.getHealth());
            player.getAttribute(org.bukkit.attribute.Attribute.MAX_HEALTH).setBaseValue(9.5);
            assertEquals(PlayerEffectsContract.Result.APPLIED, submit(runtime,
                new PlayerEffectsContract.Health(id, PlayerEffectsContract.HealthOperation.HEAL, 2048)));
            assertEquals(9.5, player.getHealth());
            // The same regain event as the combat heal judges it: a plugin refusing it rejects the effect.
            org.bukkit.Bukkit.getPluginManager().registerEvents(new org.bukkit.event.Listener() {
                @org.bukkit.event.EventHandler public void refuse(org.bukkit.event.entity.EntityRegainHealthEvent event) { event.setCancelled(true); }
            }, MockBukkit.createMockPlugin());
            player.setHealth(4);
            assertEquals(PlayerEffectsContract.Result.REJECTED, submit(runtime,
                new PlayerEffectsContract.Health(id, PlayerEffectsContract.HealthOperation.HEAL, 3)));
            assertEquals(4, player.getHealth());
            assertEquals(20, other.getHealth());
        }
    }
    @Test void checkpointResolvesTheAuthoredPointAndRefusesMissingOrAmbiguousDestinations() {
        var world = MockBukkit.getMock().addSimpleWorld("checkpoint");
        Player player = mock(Player.class); when(player.isOnline()).thenReturn(true);
        var points = mock(WorldPointRuntime.class); var point = new WorldPoint("point:home", "poi", "Home", world.getName(), 4, 6, 70, null);
        var runtime = new PlayerEffectsRuntime(who -> player, () -> null, () -> true, () -> points);
        var request = new PlayerEffectsContract.Checkpoint(UUID.randomUUID(), new RuntimeResourceReference("theatron:world-point", "point:home"));
        when(points.snapshot()).thenReturn(List.of(point));
        assertEquals(PlayerEffectsContract.Result.APPLIED, submit(runtime, request));
        verify(player).setRespawnLocation(new Location(world, 4.5, 70, 6.5), true);
        when(points.snapshot()).thenReturn(List.of(point, point));
        assertEquals(PlayerEffectsContract.Result.REJECTED, submit(runtime, request));
        when(points.snapshot()).thenReturn(List.of()); assertEquals(PlayerEffectsContract.Result.REJECTED, submit(runtime, request));
        verify(player, times(1)).setRespawnLocation(any(), eq(true)); runtime.close();
    }
}
