package com.apeyron.theatron.module.content;

import java.util.*;
import java.util.function.*;
import net.kyori.adventure.text.Component;
import org.bukkit.entity.Player;

/** One-shot projection of committed cooldowns onto Minecraft's transient action bar. */
final class ItemCooldownFeedback implements AutoCloseable {
    record Cooldown(UUID player, String id, String label, long remainingMillis) {}
    private final Function<UUID, Player> players;
    private final Supplier<List<Cooldown>> snapshot;
    ItemCooldownFeedback(Function<UUID, Player> players, Supplier<List<Cooldown>> snapshot) {
        this.players = players; this.snapshot = snapshot;
    }
    static String identity(String item, String binding) {
        if (binding.equals("preset:charged-thrust:release") || binding.equals("preset:charged-thrust:charge")) binding = "theatron:guided-thrust";
        return item + "/" + binding;
    }
    static String label(String binding) {
        return switch (binding) {
            case "preset:lifeleech" -> "Life steal";
            case "preset:bleeding" -> "Bleeding";
            case "preset:combo" -> "Combo";
            case "preset:area-mining" -> "Area mining";
            case "preset:harvest-replant" -> "Harvest and replant";
            case "preset:cone" -> "Sweep attack";
            case "preset:hit-effect" -> "On-hit effect";
            case "preset:hit-knockback" -> "On-hit knockback";
            case "preset:lightning" -> "Lightning";
            case "preset:explosive-projectile" -> "Projectile";
            case "theatron:guided-thrust", "theatron:thrust", "preset:charged-thrust:release" -> "Charged thrust";
            default -> "Item mechanic";
        };
    }
    void refresh(UUID id, String focus) {
        try {
            var active = snapshot.get().stream().filter(row -> row.player.equals(id) && row.remainingMillis > 0).toList();
            var focused = active.stream().filter(row -> row.id.equals(focus)).findFirst()
            .orElseGet(() -> active.stream().min(Comparator.comparingLong(Cooldown::remainingMillis)).orElse(null));
            var player = players.apply(id);
            if (focused == null || player == null || !player.isOnline() || player.isDead()) return;
            String remaining = String.format(Locale.ROOT, "%.1f", Math.ceil(focused.remainingMillis / 100.0) / 10.0);
            player.sendActionBar(Component.text(focused.label + " · wait " + remaining + " s"
                + (active.size() > 1 ? " · +" + (active.size() - 1) + " cooling down" : "")));
        } catch (RuntimeException ignored) {
            // Presentation never changes admission or cooldown state.
        }
    }
    void hide(UUID id) { /* One-shot messages own no retained player state. */ }
    @Override public void close() { /* One-shot messages own no task or display handle. */ }
}
