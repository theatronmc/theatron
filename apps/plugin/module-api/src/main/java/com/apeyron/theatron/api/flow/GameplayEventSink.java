package com.apeyron.theatron.api.flow;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.Registration;
import java.util.Map;
import java.util.UUID;
import java.util.LinkedHashMap;

/** Provider-neutral ingress for module-owned normalized gameplay occurrences. */
public interface GameplayEventSink {
    Capability<GameplayEventSink> CAPABILITY = new Capability<>("theatron:flow-events", GameplayEventSink.class);
    String VERSION = "1.0.0";
    String EXTENSION_EVENT = "extension.event";
    String DEFAULT_SOURCE_CAPABILITY = "theatron:flow-events";

    void emit(Occurrence occurrence);

    default Registration register(String moduleId, String eventType) {
        return () -> {};
    }

    record Occurrence(
        String occurrenceId,
        String eventType,
        UUID playerUuid,
        Position location,
        Map<String, ?> values,
        String sourceCapability,
        String causationId
    ) {
        private static final int MAX_FIELDS = 32;
        private static final int MAX_KEY_LENGTH = 64;
        private static final int MAX_STRING_LENGTH = 256;

        public Occurrence {
            if (occurrenceId == null || occurrenceId.isBlank()) throw new IllegalArgumentException("occurrenceId is required");
            if (eventType == null || eventType.isBlank()) throw new IllegalArgumentException("eventType is required");
            if (occurrenceId.length() > 160 || eventType.length() > 96) throw new IllegalArgumentException("occurrence identity is too long");
            Map<String, Object> copy = new LinkedHashMap<>();
            for (var entry : (values == null ? Map.<String, Object>of() : values).entrySet()) {
                if (copy.size() >= MAX_FIELDS) throw new IllegalArgumentException("too many occurrence values");
                if (entry.getKey() == null || entry.getKey().isBlank() || entry.getKey().length() > MAX_KEY_LENGTH
                    || !entry.getKey().matches("[a-z][a-zA-Z0-9_.-]{0,95}")) {
                    throw new IllegalArgumentException("invalid occurrence value key");
                }
                Object value = entry.getValue();
                if (!(value instanceof String || value instanceof Number || value instanceof Boolean)) {
                    throw new IllegalArgumentException("occurrence values must be primitive");
                }
                int stringLimit = EXTENSION_EVENT.equals(eventType) ? 4096 : MAX_STRING_LENGTH;
                if (value instanceof String text && text.length() > stringLimit) {
                    throw new IllegalArgumentException("occurrence string value is too long");
                }
                if (value instanceof Number number && !Double.isFinite(number.doubleValue())) {
                    throw new IllegalArgumentException("occurrence numeric value must be finite");
                }
                copy.put(entry.getKey(), value);
            }
            values = Map.copyOf(copy);
            sourceCapability = sourceCapability == null || sourceCapability.isBlank() ? DEFAULT_SOURCE_CAPABILITY : sourceCapability;
            if (sourceCapability.length() > 128 || (!sourceCapability.isBlank()
                && !sourceCapability.matches("[a-z][a-z0-9_.:-]{0,127}"))) {
                throw new IllegalArgumentException("invalid source capability");
            }
            causationId = causationId == null ? "" : causationId;
            if (causationId.length() > 160) throw new IllegalArgumentException("causation id is too long");
        }

        @Override public Position location() { return location; }

        public Occurrence(String occurrenceId, String eventType, UUID playerUuid, Position location,
                          Map<String, ?> values, String causationId) {
            this(occurrenceId, eventType, playerUuid, location, values, DEFAULT_SOURCE_CAPABILITY, causationId);
        }

        public Occurrence(String occurrenceId, String eventType, UUID playerUuid, Position location, Map<String, ?> values) {
            this(occurrenceId, eventType, playerUuid, location, values, DEFAULT_SOURCE_CAPABILITY, "");
        }
    }

    /** Provider-neutral event position. World key is semantic, never a Bukkit world object. */
    record Position(String worldKey, double x, double y, double z, float yaw, float pitch) {
        public Position {
            if (worldKey != null && (worldKey.isBlank() || worldKey.length() > 128)) {
                throw new IllegalArgumentException("invalid event world key");
            }
            if (!Double.isFinite(x) || !Double.isFinite(y) || !Double.isFinite(z)
                || !Float.isFinite(yaw) || !Float.isFinite(pitch)) {
                throw new IllegalArgumentException("event position must be finite");
            }
        }
        public Position(String worldKey, double x, double y, double z) { this(worldKey, x, y, z, 0, 0); }
    }
}
