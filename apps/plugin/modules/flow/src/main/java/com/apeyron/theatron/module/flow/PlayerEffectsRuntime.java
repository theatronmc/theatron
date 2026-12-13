package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.ContentProvider;
import com.apeyron.theatron.api.player.PlayerEffectsContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import org.bukkit.Bukkit;
import org.bukkit.NamespacedKey;
import org.bukkit.entity.Player;
import org.bukkit.potion.PotionEffect;
import org.bukkit.potion.PotionEffectType;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import java.util.function.Supplier;

/** A typed Paper boundary, independent of Flow nodes, invocations and their registry. */
final class PlayerEffectsRuntime implements PlayerEffectsContract, AutoCloseable {
    private static final net.kyori.adventure.text.minimessage.MiniMessage MINI_MESSAGE = net.kyori.adventure.text.minimessage.MiniMessage.miniMessage();
    private final Function<UUID, Player> players;
    private final Supplier<ContentProvider> content;
    private final BooleanSupplier serverThread;
    private final Supplier<com.apeyron.theatron.api.world.WorldPointRuntime> points;
    private volatile boolean active = true;

    PlayerEffectsRuntime(Function<UUID, Player> players, Supplier<ContentProvider> content, BooleanSupplier serverThread,
                         Supplier<com.apeyron.theatron.api.world.WorldPointRuntime> points) {
        this.players = Objects.requireNonNull(players); this.content = Objects.requireNonNull(content);
        this.serverThread = Objects.requireNonNull(serverThread); this.points = Objects.requireNonNull(points);
    }
    @Override public EffectOperation<Result> submit(Request request) {
        requireThread();
        if (!active) throw new IllegalStateException("Player effects are closed");
        Objects.requireNonNull(request);
        UUID operation = UUID.randomUUID();
        Player player = request.playerId() == null ? null : players.apply(request.playerId());
        if (!(request instanceof Command command && command.asConsole()) && (player == null || !player.isOnline())) return new EffectOperation<>(operation, CompletableFuture.completedFuture(Result.REJECTED));
        try { return new EffectOperation<>(operation, CompletableFuture.completedFuture(apply(player, request) ? Result.APPLIED : Result.REJECTED)); }
        catch (RuntimeException failure) { return new EffectOperation<>(operation, CompletableFuture.failedFuture(failure)); }
    }
    @SuppressWarnings("deprecation")
    private boolean apply(Player player, Request request) {
        return switch (request) {
            case FormattedMessage message -> { player.sendMessage(MINI_MESSAGE.deserialize(message.text())); yield true; }
            case FormattedActionBar action -> { player.sendActionBar(MINI_MESSAGE.deserialize(action.text())); yield true; }
            case Item item -> PlayerInventoryEffects.give(player, item.itemKey(), item.amount(), content.get());
            case TakeItem item -> PlayerInventoryEffects.take(player, item.itemKey(), item.amount(), content.get());
            case ActionBar action -> { player.sendActionBar(net.kyori.adventure.text.Component.text(action.text())); yield true; }
            case Title title -> {
                player.showTitle(net.kyori.adventure.title.Title.title(net.kyori.adventure.text.Component.text(title.title()),
                    net.kyori.adventure.text.Component.text(title.subtitle()))); yield true;
            }
            case Health health -> {
                if (health.operation() == HealthOperation.DAMAGE) { player.damage(health.amount()); yield true; }
                // The one heal: Paper's regain event judges it, as it does the combat heal; only a refusal rejects.
                yield PlayerHealingRuntime.heal(player, health.amount(), () -> {}).outcome() != AbilityOutcome.DENIED;
            }
            case Velocity velocity -> { player.setVelocity(new org.bukkit.util.Vector(velocity.x(), velocity.y(), velocity.z())); yield true; }
            case Projectile projectile -> {
                switch (projectile.kind()) {
                    case ARROW -> player.launchProjectile(org.bukkit.entity.Arrow.class);
                    case EGG -> player.launchProjectile(org.bukkit.entity.Egg.class);
                    case ENDER_PEARL -> player.launchProjectile(org.bukkit.entity.EnderPearl.class);
                    case SNOWBALL -> player.launchProjectile(org.bukkit.entity.Snowball.class);
                }
                yield true;
            }
            case Checkpoint checkpoint -> {
                var destination = point(checkpoint.point().key());
                if (destination == null) yield false;
                player.setRespawnLocation(destination, true); yield true;
            }
            case Experience experience -> {
                if (experience.mode() == ExperienceMode.LEVELS) player.giveExpLevels(experience.amount());
                else player.giveExp(experience.amount());
                yield true;
            }
            case Potion potion -> {
                var type = PotionEffectType.getByKey(NamespacedKey.fromString(potion.effectKey()));
                yield type != null && player.addPotionEffect(new PotionEffect(type, potion.durationSeconds() * 20,
                    potion.amplifier(), false, potion.particles()));
            }
            case Sound sound -> {
                player.playSound(player.getLocation(), sound.soundKey(), org.bukkit.SoundCategory.valueOf(sound.category().name()),
                    sound.volume(), sound.pitch()); yield true;
            }
            case TeleportPoint teleport -> {
                var destination = point(teleport.point().key());
                yield destination != null && player.teleport(destination);
            }
            case Command command -> Bukkit.dispatchCommand(command.asConsole() ? Bukkit.getConsoleSender() : player,
                command.command().startsWith("/") ? command.command().substring(1) : command.command());
            case TeleportLocation teleport -> {
                var position = teleport.location(); var world = Bukkit.getWorld(position.worldId());
                yield world != null && player.teleport(new org.bukkit.Location(world, position.x(), position.y(), position.z(), position.yaw(), position.pitch()));
            }
        };
    }
    private org.bukkit.Location point(String key) {
        var source = points.get();
        if (source == null) return null;
        var matches = source.snapshot().stream().filter(point -> point.key().equals(key)).toList();
        if (matches.size() != 1) return null;
        var point = matches.getFirst(); var world = point.world() == null ? null : Bukkit.getWorld(point.world());
        if (world == null) return null;
        int y = point.y() == null ? world.getHighestBlockYAt(point.x(), point.z()) + 1 : point.y();
        return new org.bukkit.Location(world, point.x() + .5, y, point.z() + .5);
    }
    private void requireThread() { if (!serverThread.getAsBoolean()) throw new IllegalStateException("Player effects require the server thread"); }
    @Override public void close() { active = false; }
}
