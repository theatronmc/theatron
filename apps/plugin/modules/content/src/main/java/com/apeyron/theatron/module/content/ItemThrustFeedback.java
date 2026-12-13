package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.IntSupplier;
import net.kyori.adventure.text.Component;
import org.bukkit.Particle;
import org.bukkit.Sound;
import org.bukkit.entity.Player;
import org.bukkit.util.Vector;

/** Player-local charge text and a bounded first-person particle animation; owns no gameplay state. */
final class ItemThrustFeedback implements AutoCloseable {
    private final MainThread main;
    private final IntSupplier tick;
    private final Function<UUID, Player> players;
    private final Consumer<Throwable> failure;
    private final Map<UUID, View> views = new HashMap<>();
    private Registration task;

    private static final class View {
        final Player player;
        final int started, duration, maximum;
        final double minimum;
        final BooleanSupplier current;
        boolean ready, full;
        Integer dismissAt;
        View(Player player, int started, int duration, double minimum, int maximum, BooleanSupplier current) {
            this.player = player; this.started = started; this.duration = duration;
            this.minimum = minimum; this.maximum = maximum; this.current = current;
        }
    }

    ItemThrustFeedback(MainThread main, IntSupplier tick, Function<UUID, Player> players, Consumer<Throwable> failure) {
        this.main = main; this.tick = tick; this.players = players; this.failure = failure;
    }

    void start(UUID playerId, int started, int duration, double minimum, int maximum, BooleanSupplier current) {
        safely(playerId, () -> {
            hide(playerId);
            Player player = players.apply(playerId);
            if (player == null || !player.isOnline()) return;
            View view = new View(player, started, duration, minimum, maximum, current);
            views.put(playerId, view);
            player.sendActionBar(Component.text("Charging thrust · minimum " + Math.round(minimum * 100) + "%"));
            render(view);
            if (task == null) task = main.repeating(2, 2, this::update);
        });
    }

    void rejected(UUID playerId, String message) {
        safely(playerId, () -> {
            View view = views.get(playerId);
            if (view == null) return;
            view.player.sendActionBar(Component.text(message));
            view.dismissAt = tick.getAsInt() + 20;
            view.player.playSound(view.player.getLocation(), Sound.BLOCK_NOTE_BLOCK_BASS, 0.4f, 0.7f);
        });
    }

    private void update() {
        for (UUID id : List.copyOf(views.keySet())) safely(id, () -> {
            View view = views.get(id);
            if (view == null) return;
            if (!view.player.isOnline() || !view.current.getAsBoolean()) { hide(id); return; }
            if (view.dismissAt != null) {
                if (tick.getAsInt() >= view.dismissAt) hide(id);
            } else if (tick.getAsInt() - view.started > view.maximum) {
                rejected(id, "Charge expired · right-click to restart");
            } else render(view);
        });
    }

    private void render(View view) {
        int elapsed = Math.max(0, tick.getAsInt() - view.started);
        double fraction = Math.min(1, (double) elapsed / view.duration);
        boolean ready = fraction >= view.minimum, full = fraction >= 1;
        animate(view, elapsed, fraction);
        if (full && !view.full) {
            view.player.sendActionBar(Component.text("Thrust fully charged · left-click"));
            view.player.playSound(view.player.getLocation(), Sound.BLOCK_NOTE_BLOCK_PLING, 0.5f, 1.5f);
        } else if (ready && !view.ready) {
            view.player.sendActionBar(Component.text("Thrust ready · left-click"));
            view.player.playSound(view.player.getLocation(), Sound.BLOCK_NOTE_BLOCK_PLING, 0.4f, 1.1f);
        }
        view.ready = ready; view.full = full;
    }

    private void animate(View view, int elapsed, double fraction) {
        var eye = view.player.getEyeLocation();
        double yaw = Math.toRadians(eye.getYaw());
        var forward = new Vector(-Math.sin(yaw), 0, Math.cos(yaw));
        var side = new Vector(forward.getZ(), 0, -forward.getX());
        double angle = elapsed * 0.45;
        double radius = 0.28 - 0.16 * fraction;
        var point = eye.clone().add(forward.clone().multiply(0.8 + 0.25 * fraction))
            .add(side.multiply(Math.cos(angle) * radius)).add(0, -0.3 + Math.sin(angle) * radius, 0);
        view.player.spawnParticle(Particle.END_ROD, point, fraction >= view.minimum ? 2 : 1, 0, 0, 0, 0);
    }

    void hide(UUID playerId) {
        views.remove(playerId);
        if (views.isEmpty() && task != null) {
            Registration previous = task; task = null;
            try { previous.close(); } catch (RuntimeException error) { report(error); }
        }
    }

    private void safely(UUID playerId, Runnable operation) {
        try { operation.run(); } catch (RuntimeException error) { hide(playerId); report(error); }
    }

    private void report(Throwable error) {
        try { failure.accept(error); } catch (RuntimeException ignored) { /* Presentation never changes gameplay. */ }
    }

    @Override public void close() { for (UUID id : List.copyOf(views.keySet())) hide(id); }
}
