package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.ItemBleedContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.WorldEntityEffectsContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import org.bukkit.Bukkit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.entity.PlayerMock;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

final class ItemBleedsTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);
    private static final String ABILITY = "theatron:combat.bleed";

    private record Hit(int tick, WorldEntityEffectsContract.Damage damage, Optional<AbilityCausation> causation) {}

    private final AtomicInteger tick = new AtomicInteger(100);
    private final List<Throwable> failures = new ArrayList<>();
    private final List<Hit> hits = new ArrayList<>();
    private final List<Runnable> tasks = new ArrayList<>();
    private AbilityOutcome answer = AbilityOutcome.APPLIED;
    private ItemExtensionRuntime runtime;
    private PlayerMock attacker;
    private PlayerMock victim;

    private final WorldEntityEffectsContract world = new WorldEntityEffectsContract() {
        @Override public EffectOperation<Result> submit(Request request) { throw new AssertionError("Bleeds only damage"); }
        @Override public EffectOperation<Damaged> damage(Damage request) {
            hits.add(new Hit(tick.get(), request, AbilityCausation.current()));
            Damaged result = answer == AbilityOutcome.APPLIED ? Damaged.applied(request.amount()) : Damaged.refused(answer, "test");
            return new EffectOperation<>(UUID.randomUUID(), CompletableFuture.completedFuture(result));
        }
    };

    private final MainThread main = new MainThread() {
        @Override public void execute(Runnable task) { task.run(); }
        @Override public Registration later(long delay, Runnable task) { throw new AssertionError("Bleeds run on one repeating task"); }
        @Override public Registration repeating(long delay, long period, Runnable task) {
            assertEquals(1, delay); assertEquals(1, period);
            tasks.add(task);
            return () -> tasks.remove(task);
        }
    };

    @BeforeEach void setUp() throws Exception {
        MockBukkit.mock();
        var active = new ActiveContentRuntime(StatefulContentFixture.items(), ContentRuntimeFixture.plan());
        runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, tick::get, failures::add);
        runtime.bindWorldEffects(world, main);
        attacker = MockBukkit.getMock().addPlayer();
        victim = MockBukkit.getMock().addPlayer();
    }

    @AfterEach void tearDown() {
        if (runtime != null) runtime.close();
        MockBukkit.unmock();
    }

    private ItemBleedContract.Request request(PlayerMock target, int interval, int duration) {
        return new ItemBleedContract.Request(attacker.getUniqueId(), ITEM, target.getUniqueId(), 2.5, interval, duration, ABILITY);
    }

    private ItemBleedContract.Bled bleed(ItemBleedContract.Request request) {
        return runtime.bleed(request).getCompletion().toCompletableFuture().join();
    }

    private void advance(int ticks) {
        for (int index = 0; index < ticks; index++) {
            tick.incrementAndGet();
            for (Runnable task : List.copyOf(tasks)) task.run();
        }
    }

    @Test void aBleedTicksEveryIntervalFromOneIntervalAfterTheHitUntilItsDurationEnds() {
        assertEquals(new ItemBleedContract.Bled(AbilityOutcome.APPLIED, false, "started"), bleed(request(victim, 20, 100)));
        assertEquals(1, tasks.size(), "one module task while a bleed exists");
        advance(19);
        assertTrue(hits.isEmpty(), "the first tick waits one interval, outside the triggering hit's invulnerability");
        advance(101);
        assertEquals(List.of(120, 140, 160, 180, 200), hits.stream().map(Hit::tick).toList());
        for (Hit hit : hits) assertEquals(new WorldEntityEffectsContract.Damage(attacker.getUniqueId(), victim.getUniqueId(), 2.5, ABILITY),
            hit.damage(), "each tick is attributed damage through World's confirmed path");
        assertTrue(tasks.isEmpty(), "the task stops with the last bleed");
        assertTrue(failures.isEmpty());
    }

    @Test void aNewHitRefreshesTheRemainingTicksWithoutStackingOrPostponingThem() {
        bleed(request(victim, 20, 60));
        advance(30);
        assertEquals(new ItemBleedContract.Bled(AbilityOutcome.APPLIED, true, "refreshed"), bleed(request(victim, 20, 60)));
        advance(200);
        assertEquals(List.of(120, 140, 160, 180), hits.stream().map(Hit::tick).toList(),
            "the refresh restores three ticks and keeps the rhythm; no second timer, no postponed tick");
        assertTrue(tasks.isEmpty());
    }

    @Test void eachVictimBleedsOnItsOwn() {
        PlayerMock second = MockBukkit.getMock().addPlayer();
        bleed(request(victim, 20, 40));
        advance(10);
        bleed(request(second, 20, 40));
        advance(100);
        assertEquals(List.of(victim.getUniqueId(), second.getUniqueId(), victim.getUniqueId(), second.getUniqueId()),
            hits.stream().map(hit -> hit.damage().targetId()).toList());
    }

    @Test void ticksCarryTheFrameThatStartedTheBleedAndBleedDamageCannotStartOne() {
        var root = AbilityCausation.root(ITEM, Optional.of("bleed"));
        assertEquals(AbilityOutcome.APPLIED, AbilityCausation.within(root, () -> bleed(request(victim, 20, 20))).outcome());
        advance(20);
        assertEquals(Optional.of(root), hits.getFirst().causation(),
            "World generates the next level from the frame that started the bleed");

        var generated = root.generate(ABILITY).orElseThrow();
        assertEquals(new ItemBleedContract.Bled(AbilityOutcome.DENIED, false, "Bleed damage cannot start or refresh a bleed"),
            AbilityCausation.within(generated, () -> bleed(request(victim, 20, 20))));
        assertTrue(tasks.isEmpty(), "a refused start schedules nothing");
        // The frame an Item program actually runs in: admission clears the ability and keeps the lineage.
        assertEquals(new ItemBleedContract.Bled(AbilityOutcome.DENIED, false, "Bleed damage cannot start or refresh a bleed"),
            AbilityCausation.within(generated.admitting(ITEM, Optional.of("bleed")), () -> bleed(request(victim, 20, 20))),
            "a program observing a bleed tick's hit still sees it as the bleed's");
        var cone = root.generate("theatron:combat.cone").orElseThrow().admitting(ITEM, Optional.of("bleed"));
        assertEquals(AbilityOutcome.APPLIED, AbilityCausation.within(cone, () -> bleed(request(victim, 20, 20))).outcome(),
            "a hit another ability generated may still start or refresh one");

        hits.clear();
        bleed(request(victim, 20, 20));
        advance(20);
        assertEquals(Optional.empty(), hits.getFirst().causation(), "no frame at all lets World start its own chain");
    }

    @Test void aBleedEndsWithItsVictimAttackerGenerationAndProvider() throws Exception {
        ContentPlan republished = ContentRuntimeFixture.plan();
        List<Runnable> endings = List.of(
            () -> victim.setHealth(0),
            () -> runtime.onDeath(new org.bukkit.event.entity.EntityDeathEvent(victim,
                org.bukkit.damage.DamageSource.builder(org.bukkit.damage.DamageType.GENERIC).build(), new ArrayList<>())),
            () -> runtime.onQuit(new org.bukkit.event.player.PlayerQuitEvent(attacker, net.kyori.adventure.text.Component.empty())),
            () -> runtime.onWorldChange(new org.bukkit.event.player.PlayerChangedWorldEvent(attacker, attacker.getWorld())),
            () -> runtime.replaceContent(republished),
            () -> runtime.bindWorldEffects(null, main));
        for (int index = 0; index < endings.size(); index++) {
            runtime.bindWorldEffects(world, main);
            // A MockBukkit player stays dead once killed, so every ending gets a victim of its own.
            victim = MockBukkit.getMock().addPlayer();
            hits.clear();
            assertEquals(AbilityOutcome.APPLIED, bleed(request(victim, 20, 100)).outcome(), "ending " + index);
            advance(20);
            assertEquals(1, hits.size(), "ending " + index);
            endings.get(index).run();
            advance(100);
            assertEquals(1, hits.size(), "no damage after ending " + index);
            assertTrue(tasks.isEmpty(), "ending " + index);
            runtime.afterPublication();
        }
        assertEquals(new ItemBleedContract.Bled(AbilityOutcome.FAILED, false, "No damage provider is available"),
            bleed(request(victim, 20, 100)), "without World no bleed can start");
    }

    @Test void aBleedOutlivesTheCallThatStartedItAndEndsWithTheExtensionScopeThatLastSetIt() {
        var execution = new AtomicBoolean(true);
        var first = new AtomicBoolean(true);
        assertEquals(AbilityOutcome.APPLIED, inScope(execution, first, () -> bleed(request(victim, 20, 100))).outcome());
        // The starting program completed normally: its execution's authority is gone, its Extension is not.
        execution.set(false);
        advance(40);
        assertEquals(2, hits.size(), "the bleed ticks on after the call that started it");
        var second = new AtomicBoolean(true);
        assertEquals(new ItemBleedContract.Bled(AbilityOutcome.APPLIED, true, "refreshed"),
            inScope(new AtomicBoolean(true), second, () -> bleed(request(victim, 20, 100))));
        first.set(false);
        advance(20);
        assertEquals(3, hits.size(), "a refresh adopts the refreshing call's scope; the first no longer decides");
        second.set(false);
        advance(200);
        assertEquals(3, hits.size(), "no damage once the scope that last set it is retired");
        assertTrue(tasks.isEmpty(), "the retired bleed ended, and the task with it");

        // Retired before its first tick, a bleed never deals one.
        var retired = new AtomicBoolean(true);
        inScope(new AtomicBoolean(true), retired, () -> bleed(request(victim, 20, 100)));
        retired.set(false);
        advance(100);
        assertEquals(3, hits.size());
        // Where the host declared no scope, the call's own authority is the bleed's lifetime.
        var call = new AtomicBoolean(true);
        EffectInvocation.INSTANCE.invoke(() -> {
            if (!call.get()) throw new IllegalStateException("Invocation retired"); return kotlin.Unit.INSTANCE;
        }, () -> bleed(request(victim, 20, 100)));
        call.set(false);
        advance(100);
        assertEquals(3, hits.size());
        assertTrue(tasks.isEmpty());
        assertTrue(failures.isEmpty());
    }

    /** A call as the host makes it: the execution's authority, and the Extension scope that outlives it. */
    private static <T> T inScope(AtomicBoolean execution, AtomicBoolean scope, java.util.function.Supplier<T> call) {
        return EffectInvocation.INSTANCE.invoke(() -> {
            if (!execution.get()) throw new IllegalStateException("Execution retired"); return kotlin.Unit.INSTANCE;
        }, () -> {
            if (!scope.get()) throw new IllegalStateException("Extension generation retired"); return kotlin.Unit.INSTANCE;
        }, call::get);
    }

    @Test void aRefusedTickEndsTheBleedWhileACancelledOneOnlySpendsItsTurn() {
        answer = AbilityOutcome.CANCELLED;
        bleed(request(victim, 20, 60));
        advance(100);
        assertEquals(3, hits.size(), "protection refusing each tick does not end the bleed early");
        hits.clear();
        answer = AbilityOutcome.DENIED;
        bleed(request(victim, 20, 60));
        advance(100);
        assertEquals(1, hits.size(), "the recursion cap ends it");
        assertTrue(tasks.isEmpty());
    }

    @Test void refusalsLeaveEveryBleedAsItWas() {
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, bleed(request(attacker, 20, 20)).outcome(), "no bleeding oneself");
        assertEquals(AbilityOutcome.STALE, bleed(new ItemBleedContract.Request(attacker.getUniqueId(),
            new RuntimeResourceReference("theatron:item", "theatron:not_in_plan"), victim.getUniqueId(), 2.5, 20, 20, ABILITY)).outcome());
        List<PlayerMock> victims = new ArrayList<>();
        for (int index = 0; index < ItemBleeds.MAX_PER_ATTACKER; index++) {
            PlayerMock target = MockBukkit.getMock().addPlayer();
            victims.add(target);
            assertEquals(AbilityOutcome.APPLIED, bleed(request(target, 20, 20)).outcome());
        }
        assertEquals(new ItemBleedContract.Bled(AbilityOutcome.DENIED, false, "Bleed capacity is exhausted"),
            bleed(request(victim, 20, 20)));
        assertEquals(AbilityOutcome.APPLIED, bleed(request(victims.getFirst(), 20, 20)).outcome(),
            "a full attacker can still refresh a bleed it already runs");
        victim.setHealth(0);
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, bleed(request(victim, 20, 20)).outcome());
        attacker.disconnect();
        assertEquals(AbilityOutcome.STALE, bleed(request(victims.get(1), 20, 20)).outcome());
    }

    @Test void requestsOutsideTheBoundsAreRefusedBeforeReachingContent() {
        UUID player = UUID.randomUUID();
        UUID target = UUID.randomUUID();
        for (int[] bounds : new int[][] {{19, 100}, {20, 1201}, {40, 20}}) {
            assertThrows(IllegalArgumentException.class,
                () -> new ItemBleedContract.Request(player, ITEM, target, 2.5, bounds[0], bounds[1], ABILITY));
        }
        assertThrows(IllegalArgumentException.class, () -> new ItemBleedContract.Request(player, ITEM, target, 0, 20, 20, ABILITY));
        assertThrows(IllegalArgumentException.class, () -> new ItemBleedContract.Request(player, ITEM, target, 2.5, 20, 20, "bleed"));
        assertThrows(IllegalArgumentException.class, () -> new ItemBleedContract.Bled(AbilityOutcome.CANCELLED, false, "x"));
        assertThrows(IllegalArgumentException.class, () -> new ItemBleedContract.Bled(AbilityOutcome.DENIED, true, "x"));
    }
}
