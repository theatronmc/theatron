package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.player.PlayerHealingContract;
import org.bukkit.Bukkit;
import org.bukkit.attribute.Attribute;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import java.util.UUID;
import java.util.concurrent.CompletionException;
import java.util.concurrent.atomic.AtomicBoolean;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

final class PlayerHealingRuntimeTest {
    @BeforeEach void start() { MockBukkit.mock(); }
    @AfterEach void stop() { MockBukkit.unmock(); }

    private static PlayerHealingContract.Healing heal(PlayerHealingContract runtime, UUID player, double amount) {
        return runtime.heal(new PlayerHealingContract.Request(player, amount)).getCompletion().toCompletableFuture().join();
    }

    @Test void restoresExactlyTheDeltaItWritesCappedByCurrentMaximumHealth() {
        var player = MockBukkit.getMock().addPlayer();
        var bystander = MockBukkit.getMock().addPlayer();
        bystander.setHealth(4);
        try (var runtime = new PlayerHealingRuntime(Bukkit::getPlayer, Bukkit::isPrimaryThread)) {
            player.setHealth(10);
            assertEquals(new PlayerHealingContract.Healing(AbilityOutcome.APPLIED, 2.5), heal(runtime, player.getUniqueId(), 2.5));
            assertEquals(12.5, player.getHealth());
            player.setHealth(18);
            assertEquals(new PlayerHealingContract.Healing(AbilityOutcome.APPLIED, 2), heal(runtime, player.getUniqueId(), 7));
            assertEquals(20, player.getHealth());
            assertEquals(new PlayerHealingContract.Healing(AbilityOutcome.NO_ELIGIBLE_TARGET, 0), heal(runtime, player.getUniqueId(), 7));
            assertEquals(20, player.getHealth());
            player.setHealth(19.75);
            var fractional = heal(runtime, player.getUniqueId(), Math.nextUp(0.01));
            assertEquals(AbilityOutcome.APPLIED, fractional.outcome());
            assertEquals(player.getHealth() - 19.75, fractional.restored());
            player.getAttribute(Attribute.MAX_HEALTH).setBaseValue(30);
            player.setHealth(20);
            assertEquals(new PlayerHealingContract.Healing(AbilityOutcome.APPLIED, 7), heal(runtime, player.getUniqueId(), 7));
            assertEquals(27, player.getHealth());
            // A maximum lowered below current health is never enforced by lowering health here.
            player.getAttribute(Attribute.MAX_HEALTH).setBaseValue(9.5);
            double before = player.getHealth();
            assertEquals(new PlayerHealingContract.Healing(AbilityOutcome.NO_ELIGIBLE_TARGET, 0), heal(runtime, player.getUniqueId(), 1));
            assertEquals(before, player.getHealth());
            assertEquals(4, bystander.getHealth());
        }
    }

    @Test void otherPluginsJudgeTheHealThroughTheRegainEventAndFullHealthFiresNone() {
        var player = MockBukkit.getMock().addPlayer();
        var events = new java.util.ArrayList<org.bukkit.event.entity.EntityRegainHealthEvent>();
        var decision = new java.util.concurrent.atomic.AtomicReference<String>("allow");
        MockBukkit.getMock().getPluginManager().registerEvents(new org.bukkit.event.Listener() {
            @org.bukkit.event.EventHandler public void on(org.bukkit.event.entity.EntityRegainHealthEvent event) {
                events.add(event);
                assertEquals(org.bukkit.event.entity.EntityRegainHealthEvent.RegainReason.CUSTOM, event.getRegainReason());
                if (decision.get().equals("cancel")) event.setCancelled(true);
                else if (decision.get().equals("halve")) event.setAmount(event.getAmount() / 2);
            }
        }, MockBukkit.createMockPlugin());
        try (var runtime = new PlayerHealingRuntime(Bukkit::getPlayer, Bukkit::isPrimaryThread)) {
            player.setHealth(10);
            decision.set("cancel");
            assertEquals(new PlayerHealingContract.Healing(AbilityOutcome.DENIED, 0), heal(runtime, player.getUniqueId(), 4));
            assertEquals(10, player.getHealth(), "a refused heal writes nothing");
            decision.set("halve");
            assertEquals(new PlayerHealingContract.Healing(AbilityOutcome.APPLIED, 2), heal(runtime, player.getUniqueId(), 4));
            assertEquals(12, player.getHealth(), "the amount another plugin set is the amount applied");
            assertEquals(2, events.size());
            player.setHealth(20);
            decision.set("allow");
            assertEquals(new PlayerHealingContract.Healing(AbilityOutcome.NO_ELIGIBLE_TARGET, 0), heal(runtime, player.getUniqueId(), 4));
            assertEquals(2, events.size(), "nothing to heal is not offered to other plugins");
        }
    }

    @Test void unavailablePlayersAreStaleAndNothingIsWritten() {
        var player = spy(MockBukkit.getMock().addPlayer());
        try (var runtime = new PlayerHealingRuntime(id -> id.equals(player.getUniqueId()) ? player : null, () -> true)) {
            assertEquals(new PlayerHealingContract.Healing(AbilityOutcome.STALE, 0), heal(runtime, UUID.randomUUID(), 1));
            player.setHealth(10);
            clearInvocations(player);
            doReturn(false).when(player).isOnline();
            assertEquals(new PlayerHealingContract.Healing(AbilityOutcome.STALE, 0), heal(runtime, player.getUniqueId(), 1));
            doReturn(true).when(player).isOnline();
            doReturn(true).when(player).isDead();
            assertEquals(new PlayerHealingContract.Healing(AbilityOutcome.STALE, 0), heal(runtime, player.getUniqueId(), 1));
            verify(player, never()).setHealth(anyDouble());
            assertEquals(10, player.getHealth());
        }
    }

    @Test void wrongThreadClosedRuntimeAndRevokedAuthorityCommitNothing() {
        var player = MockBukkit.getMock().addPlayer();
        player.setHealth(10);
        var thread = new AtomicBoolean(false);
        try (var runtime = new PlayerHealingRuntime(Bukkit::getPlayer, thread::get)) {
            assertThrows(IllegalStateException.class, () -> runtime.heal(new PlayerHealingContract.Request(player.getUniqueId(), 1)));
            thread.set(true);
            runtime.close();
            assertThrows(IllegalStateException.class, () -> runtime.heal(new PlayerHealingContract.Request(player.getUniqueId(), 1)));
        }
        var revoked = new AtomicBoolean();
        try (var runtime = new PlayerHealingRuntime(id -> { revoked.set(true); return Bukkit.getPlayer(id); }, () -> true)) {
            var operation = com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation.INSTANCE.invoke(() -> {
                if (revoked.get()) throw new IllegalStateException("Invocation authority revoked");
                return kotlin.Unit.INSTANCE;
            }, () -> runtime.heal(new PlayerHealingContract.Request(player.getUniqueId(), 5)));
            var failure = assertThrows(CompletionException.class, () -> operation.getCompletion().toCompletableFuture().join());
            assertInstanceOf(IllegalStateException.class, failure.getCause());
        }
        assertEquals(10, player.getHealth());
    }
}
