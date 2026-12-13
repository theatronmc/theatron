package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.story.StoryValues;
import com.apeyron.theatron.api.story.ExternalValueResolver;
import me.clip.placeholderapi.PlaceholderAPI;
import org.bukkit.Bukkit;

import java.math.BigDecimal;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.BooleanSupplier;
import java.util.logging.Logger;

final class ExternalValueRuntime implements ExternalValueResolver {
    private static final long SLOW_NANOS = 5_000_000;
    private static final int SLOW_LIMIT = 3;
    private static final long CIRCUIT_NANOS = 30_000_000_000L;
    private final BooleanSupplier papiAvailable;
    private final Logger logger;
    private final PlaceholderReader reader;
    private final ConcurrentHashMap<String, Circuit> circuits = new ConcurrentHashMap<>();
    private volatile Map<String, Definition> definitions = Map.of();

    ExternalValueRuntime(BooleanSupplier papiAvailable, Logger logger) {
        this(papiAvailable, logger, (playerId, token) -> PlaceholderAPI.setPlaceholders(
            playerId == null ? null : Bukkit.getOfflinePlayer(playerId), token));
    }
    ExternalValueRuntime(BooleanSupplier papiAvailable, Logger logger, PlaceholderReader reader) {
        this.papiAvailable = papiAvailable; this.logger = logger; this.reader = reader;
    }

    void activate(Map<String, Definition> definitions) { this.definitions = Map.copyOf(definitions); circuits.clear(); }
    Map<String, Definition> definitions() { return definitions; }
    @Override public Optional<StoryValues.ValueType> typeOf(String externalKey) {
        return Optional.ofNullable(definitions.get(externalKey)).map(Definition::type);
    }

    @Override public Result resolve(UUID playerId, String externalKey) {
        Definition definition = definitions.get(externalKey);
        if (definition == null) return Result.failure(Failure.DISABLED_BINDING);
        if (!papiAvailable.getAsBoolean()) return Result.failure(Failure.UNAVAILABLE_PROVIDER);
        long now = System.nanoTime();
        Circuit circuit = circuits.get(externalKey);
        if (circuit != null && now < circuit.openUntil()) return Result.failure(Failure.CIRCUIT_OPEN);
        long started = System.nanoTime();
        String raw = reader.read(definition.scope() == StoryValues.Scope.SERVER ? null : playerId, definition.papiToken());
        long elapsed = System.nanoTime() - started;
        trackLatency(externalKey, elapsed, now);
        Result result = raw == null || raw.equals(definition.papiToken())
            ? Result.failure(Failure.UNRESOLVED_TOKEN) : parse(definition, raw);
        return result;
    }

    private void trackLatency(String key, long elapsed, long now) {
        if (elapsed <= SLOW_NANOS) { circuits.remove(key); return; }
        circuits.compute(key, (ignored, current) -> {
            int strikes = current == null ? 1 : current.strikes() + 1;
            if (strikes < SLOW_LIMIT) return new Circuit(strikes, 0);
            logger.warning("External Value binding " + key + " exceeded 5ms three times; circuit open for 30s");
            return new Circuit(strikes, now + CIRCUIT_NANOS);
        });
    }

    private static Result parse(Definition definition, String raw) {
        // Provider representations may use exponents, but parsing and expansion stay bounded.
        if (raw.length() > 64) return Result.failure(Failure.INVALID_VALUE);
        try {
            return Result.value(switch (definition.type()) {
                case BOOLEAN -> {
                    if (!"true".equalsIgnoreCase(raw) && !"false".equalsIgnoreCase(raw)) throw new IllegalArgumentException();
                    yield new StoryValues.BooleanValue(Boolean.parseBoolean(raw));
                }
                case INTEGER -> new StoryValues.IntegerValue(Long.parseLong(raw));
                case DECIMAL -> new StoryValues.DecimalValue(StoryVariableDefinition.canonical(new BigDecimal(raw)));
                case ENUM -> throw new IllegalArgumentException();
            });
        } catch (RuntimeException error) { return Result.failure(Failure.INVALID_VALUE); }
    }

    record Definition(String key, StoryValues.ValueType type, StoryValues.Scope scope, String papiToken) {}
    @FunctionalInterface interface PlaceholderReader { String read(UUID playerId, String token); }
    private record Circuit(int strikes, long openUntil) {}
}
