package com.apeyron.theatron.api.player;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.Objects;
import java.util.UUID;

/** Paper operations; node meanings and composition belong to extensions, not this module. */
public interface PlayerEffectsContract extends AtMostOnceModuleContract {
    String VERSION = "5.0.0";
    Capability<PlayerEffectsContract> CAPABILITY = new Capability<>("theatron:player-effects", PlayerEffectsContract.class);
    enum Result { APPLIED, REJECTED }
    enum ExperienceMode { POINTS, LEVELS }
    sealed interface Request extends EffectRequest permits Item, Experience, Potion, Sound, Command, TeleportPoint, TeleportLocation, ActionBar, Title, Health, Velocity, Projectile, TakeItem, Checkpoint, FormattedMessage, FormattedActionBar {}

    /** Explicit MiniMessage interpretation; the existing Flow message operation remains literal. */
    record FormattedMessage(UUID playerId, String text) implements Request {
        public FormattedMessage { Objects.requireNonNull(playerId); textValue(text); }
    }

    enum HealthOperation { DAMAGE, HEAL }
    enum ProjectileKind { ARROW, EGG, ENDER_PEARL, SNOWBALL }
    record ActionBar(UUID playerId, String text) implements Request {
        public ActionBar { Objects.requireNonNull(playerId); textValue(text); }
    }
    /** Explicit MiniMessage interpretation; ActionBar remains literal. */
    record FormattedActionBar(UUID playerId, String text) implements Request {
        public FormattedActionBar { Objects.requireNonNull(playerId); textValue(text); }
    }
    record Title(UUID playerId, String title, String subtitle) implements Request {
        public Title { Objects.requireNonNull(playerId); textValue(title); textValue(subtitle); }
    }
    record Health(UUID playerId, HealthOperation operation, double amount) implements Request {
        public Health {
            Objects.requireNonNull(playerId); Objects.requireNonNull(operation);
            if (!Double.isFinite(amount) || amount <= 0 || amount > 100_000) throw new IllegalArgumentException("Invalid health amount");
        }
    }
    record Velocity(UUID playerId, double x, double y, double z) implements Request {
        public Velocity {
            Objects.requireNonNull(playerId);
            for (double coordinate : new double[] { x, y, z }) if (!Double.isFinite(coordinate) || Math.abs(coordinate) > 100)
                throw new IllegalArgumentException("Invalid velocity");
        }
    }
    record Projectile(UUID playerId, ProjectileKind kind) implements Request {
        public Projectile { Objects.requireNonNull(playerId); Objects.requireNonNull(kind); }
    }
    /** Remove the full quantity or leave inventory unchanged. */
    record TakeItem(UUID playerId, String itemKey, int amount) implements Request {
        public TakeItem { Objects.requireNonNull(playerId); key(itemKey); range(amount, 1, 64); }
    }
    record Checkpoint(UUID playerId, com.apeyron.theatron.api.runtime.RuntimeResourceReference point) implements Request {
        public Checkpoint {
            Objects.requireNonNull(playerId); Objects.requireNonNull(point);
            if (!"theatron:world-point".equals(point.kind())) throw new IllegalArgumentException("Map point reference required");
        }
    }
    record Item(UUID playerId, String itemKey, int amount) implements Request {
        public Item { Objects.requireNonNull(playerId); key(itemKey); range(amount, 1, 64); }
    }
    record Experience(UUID playerId, ExperienceMode mode, int amount) implements Request {
        public Experience { Objects.requireNonNull(playerId); Objects.requireNonNull(mode); range(amount, 1, mode == ExperienceMode.LEVELS ? 100 : 10_000); }
    }
    record Potion(UUID playerId, String effectKey, int durationSeconds, int amplifier, boolean particles) implements Request {
        public Potion { Objects.requireNonNull(playerId); key(effectKey); range(durationSeconds, 1, 86_400); range(amplifier, 0, 4); }
    }
    enum SoundCategory { MASTER, MUSIC, RECORDS, WEATHER, BLOCKS, HOSTILE, NEUTRAL, PLAYERS, AMBIENT, VOICE }
    record Sound(UUID playerId, String soundKey, float volume, float pitch, SoundCategory category) implements Request {
        public Sound(UUID playerId, String soundKey, float volume, float pitch) {
            this(playerId, soundKey, volume, pitch, SoundCategory.MASTER);
        }
        public Sound {
            Objects.requireNonNull(playerId); key(soundKey); Objects.requireNonNull(category);
            if (!Float.isFinite(volume) || volume < 0 || volume > 16 || !Float.isFinite(pitch) || pitch < 0 || pitch > 2)
                throw new IllegalArgumentException("Invalid sound volume or pitch");
        }
    }
    record Command(UUID playerId, String command, boolean asConsole) implements Request {
        public Command {
            if (!asConsole) Objects.requireNonNull(playerId);
            if (command == null || command.isBlank() || command.length() > 4096 || command.indexOf('\n') >= 0 || command.indexOf('\r') >= 0)
                throw new IllegalArgumentException("Invalid command");
        }
    }
    record TeleportPoint(UUID playerId, com.apeyron.theatron.api.runtime.RuntimeResourceReference point) implements Request {
        public TeleportPoint {
            Objects.requireNonNull(playerId); Objects.requireNonNull(point);
            if (!"theatron:world-point".equals(point.kind())) throw new IllegalArgumentException("Map point reference required");
        }
    }
    record TeleportLocation(UUID playerId, com.apeyron.theatron.api.world.WorldLocation location) implements Request {
        public TeleportLocation {
            Objects.requireNonNull(playerId); Objects.requireNonNull(location);
            if (Math.abs(location.x()) > 30_000_000 || Math.abs(location.y()) > 30_000_000 || Math.abs(location.z()) > 30_000_000)
                throw new IllegalArgumentException("Teleport destination exceeds world coordinate bounds");
        }
    }
    /** One submission, no retry. Callers needing durable recovery must use an authoritative receipt owner. */
    EffectOperation<Result> submit(Request request);

    private static void textValue(String value) {
        if (value == null || value.length() > 4096) throw new IllegalArgumentException("Text exceeds its supported length");
    }
    private static void key(String value) {
        if (value == null || value.length() > 256 || !value.matches("[a-z0-9_.-]+:[a-z0-9_./-]+"))
            throw new IllegalArgumentException("Namespaced key required");
    }
    private static void range(int value, int min, int max) {
        if (value < min || value > max) throw new IllegalArgumentException("Player effect exceeds its supported range");
    }
}
