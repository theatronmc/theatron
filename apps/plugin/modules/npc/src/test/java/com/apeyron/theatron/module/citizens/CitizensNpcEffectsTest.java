package com.apeyron.theatron.module.citizens;

import com.apeyron.theatron.api.npc.NpcEffectsContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.WorldLocation;
import java.util.*;
import net.citizensnpcs.api.npc.*;
import net.citizensnpcs.trait.FollowTrait;
import org.bukkit.Location;
import org.bukkit.entity.EntityType;
import org.bukkit.entity.LivingEntity;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class CitizensNpcEffectsTest {
    @Test void appliesProviderEffectsAndPreservesNavigationCleanup() throws Exception {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("world"); var player = server.addPlayer(); player.teleport(new Location(world, 1, 65, 1));
            var provider = mock(CitizensV2Provider.class, CALLS_REAL_METHODS);
            var registry = mock(NPCRegistry.class); var npc = mock(NPC.class, RETURNS_DEEP_STUBS); var store = mock(NPCDataStore.class);
            when(registry.iterator()).thenAnswer(call -> List.of(npc).iterator());
            when(npc.data().has("theatron.v2-placement")).thenReturn(true);
            when(npc.data().get("theatron.v2-placement")).thenReturn("actor:ada");
            when(npc.getName()).thenReturn("Ada");
            var entity = mock(LivingEntity.class); when(entity.getType()).thenReturn(EntityType.VILLAGER);
            when(entity.getLocation()).thenReturn(new Location(world, 0, 65, 0)); when(npc.getEntity()).thenReturn(entity);
            var shutdown = new CitizensShutdownState(() -> true);
            set(provider, "registry", registry); set(provider, "store", store); set(provider, "shutdown", shutdown);
            var followers = new HashMap<String, UUID>(); var targets = new HashMap<String, UUID>();
            set(provider, "flowFollowers", followers); set(provider, "flowCombatTargets", targets);
            set(provider, "flowCombatDistances", new HashMap<>()); set(provider, "navigationStates", new HashMap<>());
            var walks = new HashSet<String>(); set(provider, "flowWalks", walks);
            set(provider, "advancedOrientations", new HashSet<>(Set.of("actor:ada")));
            var ref = new RuntimeResourceReference("theatron:npc", "actor:ada"); var actor = player.getUniqueId();
            var home = new Location(world, 0, 65, 0); when(npc.getStoredLocation()).thenReturn(home); when(npc.spawn(home)).thenReturn(true); when(npc.despawn()).thenReturn(true);
            applied(provider, new NpcEffectsContract.Presence(actor, ref, NpcEffectsContract.PresenceOperation.SHOW)); verify(npc).spawn(home);
            applied(provider, new NpcEffectsContract.Rename(actor, ref, "New name")); verify(npc).setName("New name");
            when(npc.isSpawned()).thenReturn(true);
            applied(provider, new NpcEffectsContract.Movement(actor, ref, NpcEffectsContract.MovementOperation.REACH_PLAYER, 1.5));
            verify(npc.getNavigator()).setTarget(player.getLocation());
            // A walk a Flow ordered is remembered, so a hunting guard does not break it off for a mob.
            assertTrue(walks.contains("actor:ada"));
            var follow = mock(FollowTrait.class); doReturn(follow).when(npc).getOrAddTrait(FollowTrait.class);
            applied(provider, new NpcEffectsContract.Movement(actor, ref, NpcEffectsContract.MovementOperation.FOLLOW_PLAYER, 2));
            verify(follow).setFollowingMargin(2); verify(follow).follow(player); assertEquals(actor, followers.get("actor:ada"));
            assertTrue(walks.isEmpty());
            var destination = new WorldLocation(world.getUID(), 8, 70, 9, 45, 0);
            applied(provider, new NpcEffectsContract.Teleport(actor, ref, destination)); assertTrue(followers.isEmpty());
            verify(npc).teleport(new Location(world, 8, 70, 9, 45, 0), org.bukkit.event.player.PlayerTeleportEvent.TeleportCause.PLUGIN);
            var points = mock(com.apeyron.theatron.api.world.WorldPointRuntime.class);
            var point = new com.apeyron.theatron.api.world.WorldPoint("point:home", "poi", "Home", "world", 12, 13, 70, new com.google.gson.JsonObject());
            when(points.snapshot()).thenReturn(List.of(point));
            set(provider, "worldPoints", (java.util.function.Supplier<com.apeyron.theatron.api.world.WorldPointRuntime>) () -> points);
            var mapTeleport = new NpcEffectsContract.TeleportPoint(actor, ref, new RuntimeResourceReference("theatron:world-point", "point:home"));
            applied(provider, mapTeleport);
            verify(npc).teleport(new Location(world, 12.5, 70, 13.5), org.bukkit.event.player.PlayerTeleportEvent.TeleportCause.PLUGIN);
            when(points.snapshot()).thenReturn(List.of(point, point));
            assertEquals(NpcEffectsContract.Result.REJECTED, provider.submit(mapTeleport).getCompletion().toCompletableFuture().join());
            applied(provider, new NpcEffectsContract.Animation(actor, ref, NpcEffectsContract.AnimationOperation.SWING_MAIN)); verify(entity).swingMainHand();
            applied(provider, new NpcEffectsContract.Combat(actor, ref, true, 16)); assertEquals(actor, targets.get("actor:ada"));
            verify(npc.getNavigator()).setTarget(player, true);
            applied(provider, new NpcEffectsContract.Presence(actor, ref, NpcEffectsContract.PresenceOperation.HIDE));
            assertTrue(targets.isEmpty()); verify(npc).despawn(); verify(store, times(3)).saveToDisk();
            assertEquals(NpcEffectsContract.Result.REJECTED, provider.submit(new NpcEffectsContract.Movement(UUID.randomUUID(), ref, NpcEffectsContract.MovementOperation.REACH_PLAYER, 1)).getCompletion().toCompletableFuture().join());
            assertEquals(NpcEffectsContract.Result.REJECTED, provider.submit(new NpcEffectsContract.Rename(actor, new RuntimeResourceReference("theatron:npc", "actor:missing"), "Missing")).getCompletion().toCompletableFuture().join());
            shutdown.begin(); assertThrows(IllegalStateException.class, () -> provider.submit(new NpcEffectsContract.Rename(actor, ref, "Closed")));
        } finally { MockBukkit.unmock(); }
    }
    private static void applied(CitizensV2Provider provider, NpcEffectsContract.Request request) {
        assertEquals(NpcEffectsContract.Result.APPLIED, provider.submit(request).getCompletion().toCompletableFuture().join());
    }
    private static void set(Object target, String field, Object value) throws Exception {
        var member = CitizensV2Provider.class.getDeclaredField(field); member.setAccessible(true); member.set(target, value);
    }
}
