package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

final class HudRuntimeActionBarTest {
    @Test void emptyHudDoesNotEraseAnotherModulesActionBar() {
        var server = MockBukkit.mock();
        try {
            var player = server.addPlayer();
            player.sendActionBar(net.kyori.adventure.text.Component.text("Cooldown · 1,5 s"));
            assertEquals("Cooldown · 1,5 s", net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer
                .plainText().serialize(player.nextActionBar()));
            try (var runtime = new HudRuntime(new IdleMainThread(), 10,
                () -> HudPlan.empty("0".repeat(64)), ignored -> true)) {
                runtime.refreshAll();
                assertNull(player.nextActionBar(), "HUD without an Action Bar must leave the shared channel alone");
            }
        } finally {
            MockBukkit.unmock();
        }
    }

    @Test void removingOwnedHudActionBarClearsItExactlyOnce() {
        var server = MockBukkit.mock();
        try {
            var player = server.addPlayer();
            var layout = new HudPlan.Layout("layout", HudPlan.Display.ACTIONBAR, "HUD", java.util.List.of());
            var definition = new HudPlan.Definition("hud", "presentation", "font", java.util.Map.of(),
                java.util.Map.of(layout.key(), layout));
            var plans = new java.util.concurrent.atomic.AtomicReference<>(new HudPlan("1".repeat(64), java.util.Map.of("hud", definition)));
            try (var runtime = new HudRuntime(new IdleMainThread(), 10, plans::get, ignored -> true)) {
                runtime.refreshAll();
                assertEquals("HUD", net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer
                    .plainText().serialize(player.nextActionBar()));
                plans.set(HudPlan.empty("2".repeat(64)));
                runtime.refreshAll();
                assertEquals(net.kyori.adventure.text.Component.empty(), player.nextActionBar());
                runtime.refreshAll();
                assertNull(player.nextActionBar(), "HUD must not keep erasing another module after relinquishing the channel");
            }
        } finally {
            MockBukkit.unmock();
        }
    }

    private static final class IdleMainThread implements MainThread {
        @Override public void execute(Runnable task) { task.run(); }
        @Override public Registration later(long delayTicks, Runnable task) { return () -> {}; }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) { return () -> {}; }
    }
}
