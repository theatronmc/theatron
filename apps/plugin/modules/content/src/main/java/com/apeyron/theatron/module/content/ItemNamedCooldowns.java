package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.content.ItemCooldownContract;
import com.apeyron.theatron.api.content.ItemCooldownKey;
import com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.function.LongSupplier;

/** Content-owned, insertion-bounded named deadlines. Reads never initialize or prune state. */
final class ItemNamedCooldowns {
    private static final int MAX_COOLDOWNS = 10_000;
    private final ActiveContentRuntime content;
    private final LongSupplier clockMillis;
    private final Consumer<ItemCooldownKey> checkAccess;
    private final Map<ItemCooldownKey, Deadline> deadlines = new LinkedHashMap<>();
    private long retirement;

    ItemNamedCooldowns(ActiveContentRuntime content, LongSupplier clockMillis, Consumer<ItemCooldownKey> checkAccess) {
        this.content = Objects.requireNonNull(content);
        this.clockMillis = Objects.requireNonNull(clockMillis);
        this.checkAccess = Objects.requireNonNull(checkAccess);
    }

    boolean ready(ItemCooldownKey key) {
        Access access = capture(key);
        if (status(key, access) != null) throw new IllegalStateException("Cooldown owner unavailable");
        long now = clockMillis.getAsLong();
        if (status(key, access) != null) throw new IllegalStateException("Cooldown owner unavailable");
        Deadline deadline = deadlines.get(key);
        return deadline == null || deadline.generation != access.generation || deadline.millis <= now;
    }

    ItemCooldownContract.Result set(ItemCooldownContract.Request request) {
        Objects.requireNonNull(request, "request");
        ItemCooldownKey key = request.key();
        Access access = capture(key);
        var unavailable = status(key, access);
        if (unavailable != null) return unavailable;
        long deadline = Math.addExact(clockMillis.getAsLong(), request.ticks() * 50L);
        unavailable = status(key, access);
        if (unavailable != null) return unavailable;
        EffectInvocation.requireActive();
        requireCurrent(key, access);
        if (!deadlines.containsKey(key) && deadlines.size() >= MAX_COOLDOWNS)
            deadlines.remove(deadlines.keySet().iterator().next());
        deadlines.put(key, new Deadline(access.generation, deadline));
        return ItemCooldownContract.Result.APPLIED;
    }

    private Access capture(ItemCooldownKey key) {
        Objects.requireNonNull(key, "key");
        checkAccess.accept(key);
        return new Access(content.generation(), retirement, Bukkit.getPlayer(key.playerId()));
    }

    private ItemCooldownContract.Result status(ItemCooldownKey key, Access access) {
        var result = !access.generation.plan().items().containsKey(key.item().key())
            ? ItemCooldownContract.Result.ITEM_UNAVAILABLE
            : access.player == null || !access.player.isOnline() || access.player.isDead()
                ? ItemCooldownContract.Result.PLAYER_UNAVAILABLE : null;
        requireCurrent(key, access);
        return result;
    }

    private void requireCurrent(ItemCooldownKey key, Access access) {
        checkAccess.accept(key);
        if (content.generation() != access.generation || retirement != access.retirement)
            throw new IllegalStateException("Cooldown lifetime changed during access");
    }

    java.util.List<ItemCooldownFeedback.Cooldown> cooldownSnapshot() {
        long now = clockMillis.getAsLong();
        var generation = content.generation();
        return deadlines.entrySet().stream().filter(entry -> entry.getValue().generation == generation)
            .map(entry -> new ItemCooldownFeedback.Cooldown(entry.getKey().playerId(),
                ItemCooldownFeedback.identity(entry.getKey().item().key(), entry.getKey().name()), ItemCooldownFeedback.label(entry.getKey().name()),
                Math.max(0, entry.getValue().millis - now))).toList();
    }

    void retirePlayer(UUID playerId) {
        retirement++;
        deadlines.keySet().removeIf(key -> key.playerId().equals(playerId));
    }

    void reset() { retirement++; deadlines.clear(); }

    private record Access(ActiveContentRuntime.Generation generation, long retirement, Player player) {}
    private record Deadline(ActiveContentRuntime.Generation generation, long millis) {}
}
