package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.WorldEntityEffectsContract;
import com.apeyron.theatron.api.world.WorldEntityEffectsContract.Damage;
import com.apeyron.theatron.api.world.WorldEntityEffectsContract.Damaged;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.OptionalDouble;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.bukkit.Location;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Zombie;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.entity.ZombieMock;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class WorldEntityEffectsRuntimeTest {
    private static final String ABILITY = "theatron:world.damage-entity";

    @Test void potionAndKnockbackShareTargetActorAndInvocationLifetimeGuards() {
        MockBukkit.mock();
        try {
            var actor = mock(org.bukkit.entity.Player.class); when(actor.isOnline()).thenReturn(true);
            var target = mock(org.bukkit.entity.LivingEntity.class); when(target.isValid()).thenReturn(true);
            when(actor.getLocation()).thenReturn(new org.bukkit.Location(null, 0, 64, 0));
            when(target.getLocation()).thenReturn(new org.bukkit.Location(null, 0, 67, 4));
            var playerId = java.util.UUID.randomUUID(); var targetId = java.util.UUID.randomUUID();
            var requests = java.util.List.of(
                new WorldEntityEffectsContract.Potion(playerId, targetId, "minecraft:speed", 1, 0),
                new WorldEntityEffectsContract.Knockback(playerId, targetId, 5),
                new WorldEntityEffectsContract.Launch(playerId, targetId, 2, 0.5));
            for (var request : requests) {
                var missing = new WorldEntityEffectsRuntime(id -> actor, id -> null, () -> true);
                assertEquals(WorldEntityEffectsContract.Result.TARGET_UNAVAILABLE, missing.submit(request).getCompletion().toCompletableFuture().join());
                when(actor.isOnline()).thenReturn(false);
                assertEquals(WorldEntityEffectsContract.Result.ACTOR_UNAVAILABLE, missing.submit(request).getCompletion().toCompletableFuture().join());
                when(actor.isOnline()).thenReturn(true);
                var allowed = new java.util.concurrent.atomic.AtomicBoolean(true);
                var effects = new WorldEntityEffectsRuntime(id -> actor, id -> { allowed.set(false); return target; }, () -> true);
                var operation = com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation.INSTANCE.invoke(() -> {
                    if (!allowed.get()) throw new IllegalStateException("Invocation retired"); return kotlin.Unit.INSTANCE;
                }, () -> effects.submit(request));
                var failure = assertThrows(java.util.concurrent.CompletionException.class, () -> operation.getCompletion().toCompletableFuture().join());
                assertEquals("Invocation retired", failure.getCause().getMessage());
                effects.close(); assertThrows(IllegalStateException.class, () -> effects.submit(request));
                var offThread = new WorldEntityEffectsRuntime(id -> actor, id -> target, () -> false);
                assertThrows(IllegalStateException.class, () -> offThread.submit(request));
            }
            verify(target, never()).setVelocity(any()); verify(target, never()).addPotionEffect(any());
        } finally { MockBukkit.unmock(); }
    }

    @Test void coincidentAndSelfKnockbackUseCurrentFacingAndZeroClearsVelocity() {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("facing");
            var actor = server.addPlayer(); var target = server.addPlayer();
            actor.teleport(new org.bukkit.Location(world, 0, 64, 0, 90, 0));
            target.teleport(new org.bukkit.Location(world, 0, 64, 0));
            var effects = new WorldEntityEffectsRuntime(server::getPlayer, server::getEntity, server::isPrimaryThread);
            for (var selected : java.util.List.of(actor, target)) {
                assertEquals(WorldEntityEffectsContract.Result.DISPATCHED, effects.submit(new WorldEntityEffectsContract.Knockback(
                    actor.getUniqueId(), selected.getUniqueId(), 16)).getCompletion().toCompletableFuture().join());
                assertEquals(-16, selected.getVelocity().getX(), 1e-12);
                assertEquals(0, selected.getVelocity().getY(), 1e-12); assertEquals(0, selected.getVelocity().getZ(), 1e-12);
                effects.submit(new WorldEntityEffectsContract.Knockback(actor.getUniqueId(), selected.getUniqueId(), 0)).getCompletion().toCompletableFuture().join();
                assertEquals(0, selected.getVelocity().lengthSquared());
            }
        } finally { MockBukkit.unmock(); }
    }

    @Test void rejectedPotionApplicationIsStillDispatchedButUnknownTypeNeverMutates() {
        MockBukkit.mock();
        try {
            var actor = mock(org.bukkit.entity.Player.class); when(actor.isOnline()).thenReturn(true);
            var target = mock(org.bukkit.entity.LivingEntity.class); when(target.isValid()).thenReturn(true);
            when(target.addPotionEffect(any())).thenReturn(false);
            var effects = new WorldEntityEffectsRuntime(id -> actor, id -> target, () -> true);
            var playerId = java.util.UUID.randomUUID(); var targetId = java.util.UUID.randomUUID();
            assertEquals(WorldEntityEffectsContract.Result.DISPATCHED, effects.submit(new WorldEntityEffectsContract.Potion(
                playerId, targetId, "minecraft:speed", 1, 0)).getCompletion().toCompletableFuture().join());
            var effect = org.mockito.ArgumentCaptor.forClass(org.bukkit.potion.PotionEffect.class);
            verify(target).addPotionEffect(effect.capture());
            assertEquals(1, effect.getValue().getDuration()); assertEquals(0, effect.getValue().getAmplifier());
            assertTrue(effect.getValue().isAmbient()); assertTrue(effect.getValue().hasParticles()); assertTrue(effect.getValue().hasIcon());
            assertThrows(java.util.concurrent.CompletionException.class, () -> effects.submit(new WorldEntityEffectsContract.Potion(
                playerId, targetId, "minecraft:missing", 1, 0)).getCompletion().toCompletableFuture().join());
            verify(target, times(1)).addPotionEffect(any());
            for (int duration : new int[] {0, 1_728_001}) assertThrows(IllegalArgumentException.class,
                () -> new WorldEntityEffectsContract.Potion(playerId, targetId, "minecraft:speed", duration, 0));
            for (int amplifier : new int[] {-1, 256}) assertThrows(IllegalArgumentException.class,
                () -> new WorldEntityEffectsContract.Potion(playerId, targetId, "minecraft:speed", 1, amplifier));
            for (String key : new String[] {"speed", "Minecraft:speed", "minecraft:", "a:" + "b".repeat(127)})
                assertThrows(IllegalArgumentException.class, () -> new WorldEntityEffectsContract.Potion(playerId, targetId, key, 1, 0));
            for (double strength : new double[] {-1, Math.nextUp(16.0), Double.NaN, Double.POSITIVE_INFINITY})
                assertThrows(IllegalArgumentException.class, () -> new WorldEntityEffectsContract.Knockback(playerId, targetId, strength));
        } finally { MockBukkit.unmock(); }
    }

    @Test void knockbackRechecksAuthorityAfterLiveLocationReads() {
        var actor = mock(org.bukkit.entity.Player.class); when(actor.isOnline()).thenReturn(true);
        var target = mock(org.bukkit.entity.LivingEntity.class); when(target.isValid()).thenReturn(true);
        when(target.getLocation()).thenReturn(new org.bukkit.Location(null, 0, 67, 4));
        var allowed = new java.util.concurrent.atomic.AtomicBoolean(true);
        when(actor.getLocation()).thenAnswer(call -> { allowed.set(false); return new org.bukkit.Location(null, 0, 64, 0); });
        var effects = new WorldEntityEffectsRuntime(id -> actor, id -> target, () -> true);
        var request = new WorldEntityEffectsContract.Knockback(java.util.UUID.randomUUID(), java.util.UUID.randomUUID(), 5);
        var operation = com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation.INSTANCE.invoke(() -> {
            if (!allowed.get()) throw new IllegalStateException("Invocation retired"); return kotlin.Unit.INSTANCE;
        }, () -> effects.submit(request));
        assertThrows(java.util.concurrent.CompletionException.class, () -> operation.getCompletion().toCompletableFuture().join());
        verify(target, never()).setVelocity(any());
        when(actor.getLocation()).thenAnswer(call -> { when(target.isValid()).thenReturn(false); return new org.bukkit.Location(null, 0, 64, 0); });
        assertEquals(WorldEntityEffectsContract.Result.TARGET_UNAVAILABLE, effects.submit(request).getCompletion().toCompletableFuture().join());
        verify(target, never()).setVelocity(any());
    }

    @Test void knockbackUsesCurrentFullXyzDirectionAndReplacesVelocity() {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("knockback");
            var actor = server.addPlayer(); var target = server.addPlayer();
            actor.teleport(new org.bukkit.Location(world, 0, 64, 0));
            var request = new WorldEntityEffectsContract.Knockback(actor.getUniqueId(), target.getUniqueId(), 5);
            target.teleport(new org.bukkit.Location(world, 0, 67, 4));
            target.setVelocity(new org.bukkit.util.Vector(7, 8, 9));
            var effects = new WorldEntityEffectsRuntime(server::getPlayer, server::getEntity, server::isPrimaryThread);
            assertEquals(WorldEntityEffectsContract.Result.DISPATCHED, effects.submit(request).getCompletion().toCompletableFuture().join());
            assertEquals(0, target.getVelocity().getX(), 1e-12);
            assertEquals(3, target.getVelocity().getY(), 1e-12);
            assertEquals(4, target.getVelocity().getZ(), 1e-12);
            assertEquals(0, actor.getVelocity().lengthSquared());
        } finally { MockBukkit.unmock(); }
    }

    @Test void potionPreservesTicksAmplifierAndThreeArgumentDefaultsOnTheSelectedEntity() {
        var server = MockBukkit.mock();
        try {
            var actor = server.addPlayer();
            var target = server.addPlayer();
            var effects = new WorldEntityEffectsRuntime(server::getPlayer, server::getEntity, server::isPrimaryThread);
            assertEquals(WorldEntityEffectsContract.Result.DISPATCHED, effects.submit(new WorldEntityEffectsContract.Potion(
                actor.getUniqueId(), target.getUniqueId(), "minecraft:speed", 1_728_000, 255)).getCompletion().toCompletableFuture().join());
            var potion = target.getPotionEffect(org.bukkit.potion.PotionEffectType.SPEED);
            assertNotNull(potion); assertEquals(1_728_000, potion.getDuration()); assertEquals(255, potion.getAmplifier());
            assertTrue(potion.isAmbient()); assertTrue(potion.hasParticles()); assertTrue(potion.hasIcon());
            assertTrue(actor.getActivePotionEffects().isEmpty());
        } finally { MockBukkit.unmock(); }
    }

    @Test void damageHandlerClaimsAtLowestAndSeesPreCancelledEvents() throws Exception {
        // MockBukkit never honours ignoreCancelled; the declaration is the Paper-facing evidence.
        var handler = WorldEntityEffectsRuntime.class.getMethod("claim", EntityDamageByEntityEvent.class).getAnnotation(EventHandler.class);
        assertEquals(EventPriority.LOWEST, handler.priority());
        assertFalse(handler.ignoreCancelled());
    }

    @Test void confirmedDamageReportsTheHealthLostWithPlayerAttributionInsideItsFrame() {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("confirmed");
            var plugin = MockBukkit.createMockPlugin();
            var actor = server.addPlayer();
            var effects = listening(server, plugin);
            var observer = observe(server, plugin);
            var target = zombie(server, world.getSpawnLocation());
            assertEquals(Damaged.applied(3.5), damage(effects, actor.getUniqueId(), target.getUniqueId(), 3.5));
            assertEquals(16.5, target.getHealth(), 1e-12);
            // Kill credit: Paper's own attributed event names the player as the damager.
            assertEquals(1, observer.events.size());
            assertEquals(actor.getUniqueId(), observer.events.getFirst().getDamager().getUniqueId());
            var frame = observer.frames.getFirst().orElseThrow();
            assertEquals(1, frame.depth()); assertEquals(Optional.of(ABILITY), frame.ability());
            assertTrue(frame.item().isEmpty()); assertTrue(frame.binding().isEmpty());
            assertTrue(AbilityCausation.current().isEmpty(), "the frame closes with the call");
            // The amount is what the victim lost, not what was asked: a later reduction and overkill both show.
            Listener armour = new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void reduce(EntityDamageByEntityEvent event) { event.setDamage(1.25); }
            };
            server.getPluginManager().registerEvents(armour, plugin);
            assertEquals(Damaged.applied(1.25), damage(effects, actor.getUniqueId(), target.getUniqueId(), 3.5));
            HandlerList.unregisterAll(armour);
            target.setHealth(2);
            assertEquals(Damaged.applied(2), damage(effects, actor.getUniqueId(), target.getUniqueId(), 7));
            assertEquals(0, target.getHealth());
        } finally { MockBukkit.unmock(); }
    }

    @Test void cancellationAtALaterPriorityLeavesHealthAndIsReportedAsCancelled() {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("cancelled");
            var plugin = MockBukkit.createMockPlugin();
            var actor = server.addPlayer();
            var effects = listening(server, plugin);
            var observer = observe(server, plugin);
            var target = zombie(server, world.getSpawnLocation());
            // A protection provider decides at HIGHEST, after World's claim and every normal handler.
            server.getPluginManager().registerEvents(new Listener() {
                @EventHandler(priority = EventPriority.HIGHEST) public void protect(EntityDamageByEntityEvent event) { event.setCancelled(true); }
            }, plugin);
            var result = damage(effects, actor.getUniqueId(), target.getUniqueId(), 5);
            assertEquals(AbilityOutcome.CANCELLED, result.outcome()); assertEquals(OptionalDouble.empty(), result.dealt());
            assertEquals(20, target.getHealth());
            assertTrue(observer.events.getFirst().isCancelled(), "observers still see the generated event");
        } finally { MockBukkit.unmock(); }
    }

    @Test void hitsThatRemoveNoHealthReportNoEligibleTarget() {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("no-effect");
            var plugin = MockBukkit.createMockPlugin();
            var actor = server.addPlayer();
            var effects = listening(server, plugin);
            var target = zombie(server, world.getSpawnLocation());
            Listener zero = new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void absorb(EntityDamageByEntityEvent event) { event.setDamage(0); }
            };
            server.getPluginManager().registerEvents(zero, plugin);
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, damage(effects, actor.getUniqueId(), target.getUniqueId(), 5).outcome());
            HandlerList.unregisterAll(zero);
            // An immune target: the event is raised but nothing changes. Paper pre-cancels it instead (cancelled).
            target.setInvulnerable(true);
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, damage(effects, actor.getUniqueId(), target.getUniqueId(), 5).outcome());
            assertEquals(20, target.getHealth());
            // Invulnerability frames: Paper returns before raising any event, and health does not move.
            var framed = mock(org.bukkit.entity.LivingEntity.class);
            when(framed.isValid()).thenReturn(true); when(framed.getHealth()).thenReturn(20.0);
            var frames = new WorldEntityEffectsRuntime(server::getPlayer, id -> framed, server::isPrimaryThread);
            var result = damage(frames, actor.getUniqueId(), UUID.randomUUID(), 5);
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, result.outcome()); assertTrue(result.detail().contains("no damage event"));
            verify(framed).damage(5, actor);
        } finally { MockBukkit.unmock(); }
    }

    @Test void healthLostWithoutADamageEventIsNeverConfirmed() {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("unconfirmed");
            var plugin = MockBukkit.createMockPlugin();
            var actor = server.addPlayer();
            var effects = listening(server, plugin);
            // MockBukkit's own damage(amount, source) subtracts health and raises nothing; Paper never does that.
            var plain = world.spawn(world.getSpawnLocation(), Zombie.class);
            var result = damage(effects, actor.getUniqueId(), plain.getUniqueId(), 3);
            assertEquals(AbilityOutcome.FAILED, result.outcome()); assertTrue(result.dealt().isEmpty());
        } finally { MockBukkit.unmock(); }
    }

    @Test void recursionDepthStopsAtFourAndTheFifthLevelRefusesWithNoEvent() {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("depth");
            var plugin = MockBukkit.createMockPlugin();
            var actor = server.addPlayer();
            var effects = listening(server, plugin);
            var observer = observe(server, plugin);
            var target = zombie(server, world.getSpawnLocation());
            var item = new RuntimeResourceReference("theatron:item", "theatron:lightning_sword");
            var root = AbilityCausation.root(item, Optional.of("use"));
            // No reservation or program here: each level is the next piece of work the previous level admitted.
            AbilityCausation work = root;
            for (int depth = 1; depth <= AbilityCausation.MAX_DEPTH; depth++) {
                var admitting = work;
                var result = AbilityCausation.within(admitting, () -> damage(effects, actor.getUniqueId(), target.getUniqueId(), 1));
                assertEquals(AbilityOutcome.APPLIED, result.outcome(), "depth " + depth);
                var generated = observer.frames.getLast().orElseThrow();
                assertEquals(depth, generated.depth()); assertEquals(root.chainId(), generated.chainId());
                assertEquals(Optional.of(ABILITY), generated.ability());
                assertEquals(Optional.of(item), generated.item()); assertEquals(Optional.of("use"), generated.binding());
                work = generated.admitting(item, Optional.of("use"));
            }
            int events = observer.events.size();
            var fifth = work;
            var refused = AbilityCausation.within(fifth, () -> damage(effects, actor.getUniqueId(), target.getUniqueId(), 1));
            assertEquals(AbilityOutcome.DENIED, refused.outcome()); assertTrue(refused.detail().contains("depth"));
            assertEquals(events, observer.events.size(), "the fifth level raises no event");
            assertEquals(16, target.getHealth());
            // Damage outside any frame starts its own chain at depth 1.
            assertEquals(AbilityOutcome.APPLIED, damage(effects, actor.getUniqueId(), target.getUniqueId(), 1).outcome());
            var unrelated = observer.frames.getLast().orElseThrow();
            assertEquals(1, unrelated.depth()); assertNotEquals(root.chainId(), unrelated.chainId());
        } finally { MockBukkit.unmock(); }
    }

    @Test void damageNestedInsideAnotherHandlerIsConfirmedSeparatelyOneLevelDeeper() {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("nested");
            var plugin = MockBukkit.createMockPlugin();
            var actor = server.addPlayer();
            var effects = listening(server, plugin);
            var observer = observe(server, plugin);
            var first = zombie(server, world.getSpawnLocation());
            var second = zombie(server, world.getSpawnLocation());
            var inner = new AtomicReference<Damaged>();
            server.getPluginManager().registerEvents(new Listener() {
                @EventHandler(priority = EventPriority.NORMAL) public void chain(EntityDamageByEntityEvent event) {
                    if (inner.get() == null && event.getEntity().getUniqueId().equals(first.getUniqueId()))
                        inner.set(damage(effects, actor.getUniqueId(), second.getUniqueId(), 2));
                }
            }, plugin);
            assertEquals(Damaged.applied(3), damage(effects, actor.getUniqueId(), first.getUniqueId(), 3));
            assertEquals(Damaged.applied(2), inner.get());
            assertEquals(List.of(second.getUniqueId(), first.getUniqueId()),
                observer.events.stream().map(event -> event.getEntity().getUniqueId()).toList());
            assertEquals(2, observer.frames.getFirst().orElseThrow().depth());
            assertEquals(1, observer.frames.getLast().orElseThrow().depth());
            assertEquals(observer.frames.getFirst().orElseThrow().chainId(), observer.frames.getLast().orElseThrow().chainId());
        } finally { MockBukkit.unmock(); }
    }

    @Test void unavailableActorsAndTargetsAreRefusedAndSelfDamageIsExplicit() {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("targets");
            var plugin = MockBukkit.createMockPlugin();
            var actor = new PaperPlayer(server, "Self");
            server.addPlayer(actor);
            var effects = listening(server, plugin);
            var observer = observe(server, plugin);
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, damage(effects, actor.getUniqueId(), UUID.randomUUID(), 2).outcome());
            var nonliving = world.dropItem(world.getSpawnLocation(), new org.bukkit.inventory.ItemStack(org.bukkit.Material.STONE));
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, damage(effects, actor.getUniqueId(), nonliving.getUniqueId(), 2).outcome());
            var dead = zombie(server, world.getSpawnLocation()); dead.setHealth(0);
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, damage(effects, actor.getUniqueId(), dead.getUniqueId(), 2).outcome());
            var removed = zombie(server, world.getSpawnLocation()); removed.remove();
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, damage(effects, actor.getUniqueId(), removed.getUniqueId(), 2).outcome());
            assertTrue(observer.events.isEmpty(), "no refusal raised a damage event");
            assertEquals(20, actor.getHealth());
            // Targeting the actor is an explicit choice, never a fallback for a missing target.
            assertEquals(Damaged.applied(2), damage(effects, actor.getUniqueId(), actor.getUniqueId(), 2));
            assertEquals(18, actor.getHealth());
            assertEquals(actor.getUniqueId(), observer.events.getFirst().getEntity().getUniqueId());
            actor.disconnect();
            assertEquals(AbilityOutcome.STALE, damage(effects, actor.getUniqueId(), actor.getUniqueId(), 2).outcome());
        } finally { MockBukkit.unmock(); }
    }

    @Test void deadAndOfflineTargetsAreRefusedAndPaperFailuresAreNotRetried() {
        var actor = mock(org.bukkit.entity.Player.class); when(actor.isOnline()).thenReturn(true);
        var target = mock(org.bukkit.entity.Player.class);
        var effects = new WorldEntityEffectsRuntime(id -> actor, id -> target, () -> true);
        var playerId = UUID.randomUUID(); var targetId = UUID.randomUUID();
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, damage(effects, playerId, targetId, 1).outcome());
        when(target.isValid()).thenReturn(true); when(target.isOnline()).thenReturn(true); when(target.isDead()).thenReturn(true);
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, damage(effects, playerId, targetId, 1).outcome());
        when(target.isDead()).thenReturn(false); when(target.isOnline()).thenReturn(false);
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, damage(effects, playerId, targetId, 1).outcome());
        verify(target, never()).damage(anyDouble(), any(org.bukkit.entity.Entity.class));
        when(target.isOnline()).thenReturn(true);
        doThrow(new IllegalStateException("Paper failure")).when(target).damage(1, actor);
        assertThrows(java.util.concurrent.CompletionException.class, () -> effects.damage(new Damage(playerId, targetId, 1, ABILITY))
            .getCompletion().toCompletableFuture().join());
        verify(target, times(1)).damage(1, actor);
        assertTrue(AbilityCausation.current().isEmpty(), "a failing call still closes its frame");
    }

    @Test void revokedInvocationCannotCommitAfterEntityLookup() {
        var actor = mock(org.bukkit.entity.Player.class); when(actor.isOnline()).thenReturn(true);
        var target = mock(org.bukkit.entity.LivingEntity.class); when(target.isValid()).thenReturn(true);
        var allowed = new java.util.concurrent.atomic.AtomicBoolean(true);
        var effects = new WorldEntityEffectsRuntime(id -> actor, id -> { allowed.set(false); return target; }, () -> true);
        var request = new Damage(UUID.randomUUID(), UUID.randomUUID(), 1, ABILITY);
        var operation = com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation.INSTANCE.invoke(() -> {
            if (!allowed.get()) throw new IllegalStateException("Invocation retired");
            return kotlin.Unit.INSTANCE;
        }, () -> effects.damage(request));
        assertThrows(java.util.concurrent.CompletionException.class, () -> operation.getCompletion().toCompletableFuture().join());
        verify(target, never()).damage(anyDouble(), any(org.bukkit.entity.Entity.class));
    }

    @Test void retirementDuringEntityResolutionCannotCommitDamage() {
        var actor = mock(org.bukkit.entity.Player.class); when(actor.isOnline()).thenReturn(true);
        var target = mock(org.bukkit.entity.LivingEntity.class); when(target.isValid()).thenReturn(true);
        var effects = new AtomicReference<WorldEntityEffectsRuntime>();
        effects.set(new WorldEntityEffectsRuntime(id -> actor, id -> { effects.get().close(); return target; }, () -> true));
        var request = new Damage(UUID.randomUUID(), UUID.randomUUID(), 1, ABILITY);
        assertThrows(java.util.concurrent.CompletionException.class, () -> effects.get().damage(request).getCompletion().toCompletableFuture().join());
        verify(target, never()).damage(anyDouble(), any(org.bukkit.entity.Entity.class));
        assertThrows(IllegalStateException.class, () -> effects.get().damage(request));
        var offThread = new WorldEntityEffectsRuntime(id -> actor, id -> target, () -> false);
        assertThrows(IllegalStateException.class, () -> offThread.damage(request));
    }

    @Test void refusesInvalidRequestsAndOutcomesBeforeAnythingIsDealt() {
        var playerId = UUID.randomUUID(); var targetId = UUID.randomUUID();
        for (double amount : new double[] {0, -1, Math.nextDown(0.01), Math.nextUp(2048.0), Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY})
            assertThrows(IllegalArgumentException.class, () -> new Damage(playerId, targetId, amount, ABILITY));
        for (String ability : new String[] {"damage", "Theatron:damage", "theatron:", "a:" + "b".repeat(81)})
            assertThrows(IllegalArgumentException.class, () -> new Damage(playerId, targetId, 1, ability));
        assertThrows(IllegalArgumentException.class, () -> new Damage(playerId, targetId, 1, null));
        assertThrows(NullPointerException.class, () -> new Damage(null, targetId, 1, ABILITY));
        assertThrows(NullPointerException.class, () -> new Damage(playerId, null, 1, ABILITY));
        for (double amount : new double[] {0.01, Math.nextUp(0.01), 2048}) assertEquals(amount, new Damage(playerId, targetId, amount, ABILITY).amount());
        // Only applied damage reports an amount, and only the outcomes damage can reach are accepted.
        assertThrows(IllegalArgumentException.class, () -> new Damaged(AbilityOutcome.APPLIED, OptionalDouble.empty(), "applied"));
        assertThrows(IllegalArgumentException.class, () -> new Damaged(AbilityOutcome.CANCELLED, OptionalDouble.of(1), "cancelled"));
        for (double dealt : new double[] {0, -1, Double.NaN}) assertThrows(IllegalArgumentException.class, () -> Damaged.applied(dealt));
        for (var outcome : List.of(AbilityOutcome.INSUFFICIENT_RESOURCE, AbilityOutcome.PARTIAL))
            assertThrows(IllegalArgumentException.class, () -> Damaged.refused(outcome, "unreachable"));
        assertThrows(IllegalArgumentException.class, () -> Damaged.refused(AbilityOutcome.FAILED, "x".repeat(257)));
    }

    private static Damaged damage(WorldEntityEffectsRuntime effects, UUID actor, UUID target, double amount) {
        return effects.damage(new Damage(actor, target, amount, ABILITY)).getCompletion().toCompletableFuture().join();
    }

    private static WorldEntityEffectsRuntime listening(ServerMock server, org.bukkit.plugin.Plugin plugin) {
        var effects = new WorldEntityEffectsRuntime(server::getPlayer, server::getEntity, server::isPrimaryThread);
        server.getPluginManager().registerEvents(effects, plugin);
        return effects;
    }

    private static Observer observe(ServerMock server, org.bukkit.plugin.Plugin plugin) {
        var observer = new Observer();
        server.getPluginManager().registerEvents(observer, plugin);
        return observer;
    }

    private static PaperZombie zombie(ServerMock server, Location location) {
        var zombie = new PaperZombie(server);
        zombie.setLocation(location);
        server.registerEntity(zombie);
        return zombie;
    }

    /** An unrelated MONITOR observer: every damage event, and the frame current while Paper raised it. */
    static final class Observer implements Listener {
        final List<EntityDamageByEntityEvent> events = new ArrayList<>();
        final List<Optional<AbilityCausation>> frames = new ArrayList<>();
        @EventHandler(priority = EventPriority.MONITOR) public void observe(EntityDamageByEntityEvent event) {
            events.add(event); frames.add(AbilityCausation.current());
        }
    }

    /** Paper raises the attributed damage event inside damage(amount, source); MockBukkit's own call does not. */
    static final class PaperZombie extends ZombieMock {
        private boolean simulating;
        PaperZombie(ServerMock server) { super(server, UUID.randomUUID()); }
        @Override public void damage(double amount, Entity source) {
            if (simulating) { super.damage(amount, source); return; }
            simulating = true;
            try { simulateDamage(amount, source); } finally { simulating = false; }
        }
    }

    static final class PaperPlayer extends PlayerMock {
        private boolean simulating;
        PaperPlayer(ServerMock server, String name) { super(server, name); }
        @Override public void damage(double amount, Entity source) {
            if (simulating) { super.damage(amount, source); return; }
            simulating = true;
            try { simulateDamage(amount, source); } finally { simulating = false; }
        }
    }

    @Test void launchReplacesVelocityAwayOnTheGroundPlaneAndUpward() {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("launch");
            var actor = server.addPlayer(); var target = server.addPlayer();
            actor.teleport(new Location(world, 0, 64, 0, 90, 0));
            target.teleport(new Location(world, 3, 70, 4));
            var effects = new WorldEntityEffectsRuntime(server::getPlayer, server::getEntity, server::isPrimaryThread);
            // Vanilla knockback landed first in the hit's tick; a launch replaces it rather than adding to it.
            target.setVelocity(new org.bukkit.util.Vector(-5, 3, 1));
            assertEquals(WorldEntityEffectsContract.Result.DISPATCHED, effects.submit(new WorldEntityEffectsContract.Launch(
                actor.getUniqueId(), target.getUniqueId(), 2, 0.5)).getCompletion().toCompletableFuture().join());
            assertEquals(1.2, target.getVelocity().getX(), 1e-12);
            assertEquals(0.5, target.getVelocity().getY(), 1e-12, "height difference never tilts the push");
            assertEquals(1.6, target.getVelocity().getZ(), 1e-12);
            // On the actor's own column the push follows the actor's facing (yaw 90 faces -X).
            target.teleport(new Location(world, 0, 80, 0));
            effects.submit(new WorldEntityEffectsContract.Launch(actor.getUniqueId(), target.getUniqueId(), 2, 0)).getCompletion().toCompletableFuture().join();
            assertEquals(-2, target.getVelocity().getX(), 1e-12);
            assertEquals(0, target.getVelocity().getY(), 1e-12); assertEquals(0, target.getVelocity().getZ(), 1e-12);
            effects.submit(new WorldEntityEffectsContract.Launch(actor.getUniqueId(), target.getUniqueId(), 0, 0)).getCompletion().toCompletableFuture().join();
            assertEquals(0, target.getVelocity().lengthSquared());
            assertEquals(WorldEntityEffectsContract.Result.TARGET_UNAVAILABLE, effects.submit(new WorldEntityEffectsContract.Launch(
                actor.getUniqueId(), UUID.randomUUID(), 2, 0.5)).getCompletion().toCompletableFuture().join());
            for (double[] parts : new double[][] {{16.01, 0}, {0, 16.01}, {-0.1, 0}, {0, -0.1}, {Double.NaN, 0}, {0, Double.POSITIVE_INFINITY}})
                assertThrows(IllegalArgumentException.class, () -> new WorldEntityEffectsContract.Launch(
                    actor.getUniqueId(), target.getUniqueId(), parts[0], parts[1]));
        } finally { MockBukkit.unmock(); }
    }
}
