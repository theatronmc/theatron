package com.apeyron.theatron.module.flow;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Immutable event-family/filter index produced during Flow Book materialization. */
final class GameplaySubscriberCatalog {
    private static final String WILDCARD = "*";
    private final Map<GameplayEventRouter.EventType, Map<String, List<Subscriber>>> index;
    private final Set<String> variableKeys;
    private final String variableOccurrencePrefix;
    private final int size;

    private GameplaySubscriberCatalog(
        Map<GameplayEventRouter.EventType, Map<String, List<Subscriber>>> index,
        Set<String> variableKeys,
        String variableOccurrencePrefix
    ) {
        EnumMap<GameplayEventRouter.EventType, Map<String, List<Subscriber>>> copy =
            new EnumMap<>(GameplayEventRouter.EventType.class);
        int count = 0;
        for (var event : index.entrySet()) {
            Map<String, List<Subscriber>> byFilter = new LinkedHashMap<>();
            for (var filtered : event.getValue().entrySet()) {
                List<Subscriber> entries = filtered.getValue().stream()
                    .sorted(Comparator.comparing(Subscriber::sortKey))
                    .toList();
                byFilter.put(filtered.getKey(), entries);
                count += entries.size();
            }
            copy.put(event.getKey(), Map.copyOf(byFilter));
        }
        this.index = Map.copyOf(copy);
        this.variableKeys = Set.copyOf(variableKeys);
        this.variableOccurrencePrefix = variableOccurrencePrefix == null || variableOccurrencePrefix.isBlank()
            ? "story-variable-change" : variableOccurrencePrefix;
        this.size = count;
    }

    static GameplaySubscriberCatalog empty() {
        return new GameplaySubscriberCatalog(Map.of(), Set.of(), "story-variable-change");
    }

    static Builder builder() { return new Builder(); }

    List<Subscriber> match(GameplayEventRouter.Occurrence occurrence) {
        Map<String, List<Subscriber>> byFilter = index.get(occurrence.type());
        if (byFilter == null) return List.of();
        String value = filterValue(occurrence);
        List<Subscriber> result = new ArrayList<>();
        result.addAll(byFilter.getOrDefault(value, List.of()));
        if (!WILDCARD.equals(value)) result.addAll(byFilter.getOrDefault(WILDCARD, List.of()));
        result.sort(Comparator.comparing(Subscriber::sortKey));
        Set<String> seen = new HashSet<>();
        return result.stream()
            .filter(item -> item.matches(occurrence))
            .filter(item -> seen.add(item.flow().key() + "\u0000" + item.rootNodeId()))
            .toList();
    }

    Set<String> variableKeys() { return variableKeys; }

    boolean variableSubscriptions() {
        return index.containsKey(GameplayEventRouter.EventType.VARIABLE_CHANGE);
    }

    String variableOccurrencePrefix() { return variableOccurrencePrefix; }

    int size() { return size; }

    private static String filterValue(GameplayEventRouter.Occurrence occurrence) {
        return switch (occurrence.type()) {
            case BLOCK_BREAK, BLOCK_PLACE, BLOCK_INTERACTION -> value(occurrence, "blockKey");
            case ENTITY_KILL -> value(occurrence, "entityType");
            case ITEM_PICKUP -> value(occurrence, "itemKey");
            case NPC_INTERACTION -> value(occurrence, "npcKey");
            case REGION_ENTER, REGION_EXIT -> value(occurrence, "regionKey");
            case VARIABLE_CHANGE -> value(occurrence, "variableKey");
            case PLAYER_JOIN, PLAYER_RESPAWN, PLAYER_QUIT, PLAYER_DEATH, PLAYER_WORLD_CHANGE,
                PLAYER_TELEPORT, PLAYER_KILL_PLAYER, PLAYER_GAMEMODE_CHANGE, PLAYER_HELD_SLOT_CHANGE,
                PLAYER_DAMAGED -> WILDCARD;
            case ITEM_CONSUME, ITEM_DROP, ITEM_CRAFT, ITEM_EQUIP, ITEM_UNEQUIP -> value(occurrence, "itemKey");
            case PLAYER_HIT_ENTITY, PROJECTILE_HIT_ENTITY -> value(occurrence, "entityType");
            case NPC_ATTACKED -> value(occurrence, "npcKey");
            case NPC_DIED -> value(occurrence, "npcKey");
            case EXTENSION_EVENT -> value(occurrence, "pageDigest");
            case PROJECTILE_HIT_BLOCK -> value(occurrence, "blockKey");
            case QUEST_STARTED, QUEST_COMPLETED, QUEST_STATUS_CHANGED -> value(occurrence, "questKey");
            case OBJECTIVE_PROGRESSED, OBJECTIVE_COMPLETED -> value(occurrence, "objectiveKey");
        };
    }

    private static String value(GameplayEventRouter.Occurrence occurrence, String key) {
        Object value = occurrence.values().get(key);
        String text = value == null ? "" : String.valueOf(value);
        return text.isBlank() ? WILDCARD : text;
    }

    record Subscriber(
        GameplayEventRouter.EventType eventType,
        String filter,
        GlobalWorkflow flow,
        String rootNodeId,
        String amountOperator,
        Integer amount,
        String interaction
    ) {
        Subscriber {
            filter = filter == null || filter.isBlank() ? WILDCARD : filter;
        }

        String sortKey() {
            return flow.key() + "\u0000" + rootNodeId;
        }

        boolean matches(GameplayEventRouter.Occurrence occurrence) {
            if (interaction != null && !interaction.equals(occurrence.values().get("interaction"))) return false;
            if (amount == null) return true;
            Object rawValue = occurrence.values().get("amount");
            String raw = rawValue == null ? null : String.valueOf(rawValue);
            if (raw == null) return false;
            int actual;
            try { actual = Integer.parseInt(raw); }
            catch (NumberFormatException ignored) { return false; }
            return switch (amountOperator) {
                case "gte" -> actual >= amount;
                case "lte" -> actual <= amount;
                default -> actual == amount;
            };
        }
    }

    static final class Builder {
        private final Map<GameplayEventRouter.EventType, Map<String, List<Subscriber>>> index =
            new EnumMap<>(GameplayEventRouter.EventType.class);
        private final Set<String> variableKeys = new HashSet<>();
        private String variableOccurrencePrefix = "story-variable-change";

        Builder add(GameplayEventRouter.EventType eventType, String filter,
                    GlobalWorkflow flow, String rootNodeId) {
            return add(eventType, filter, flow, rootNodeId, null, null);
        }

        Builder add(GameplayEventRouter.EventType eventType, String filter,
                    GlobalWorkflow flow, String rootNodeId,
                    String amountOperator, Integer amount) {
            return add(eventType, filter, flow, rootNodeId, amountOperator, amount, null);
        }

        Builder add(GameplayEventRouter.EventType eventType, String filter,
                    GlobalWorkflow flow, String rootNodeId,
                    String amountOperator, Integer amount, String interaction) {
            String normalized = filter == null || filter.isBlank() ? WILDCARD : filter;
            index.computeIfAbsent(eventType, ignored -> new LinkedHashMap<>())
                .computeIfAbsent(normalized, ignored -> new ArrayList<>())
                .add(new Subscriber(eventType, normalized, flow, rootNodeId, amountOperator, amount, interaction));
            if (eventType == GameplayEventRouter.EventType.VARIABLE_CHANGE) {
                variableKeys.add(normalized);
            }
            return this;
        }

        Builder variableOccurrencePrefix(String prefix) {
            if (prefix != null && !prefix.isBlank()) variableOccurrencePrefix = prefix;
            return this;
        }

        GameplaySubscriberCatalog build() {
            Map<GameplayEventRouter.EventType, Map<String, List<Subscriber>>> copy = new EnumMap<>(index);
            return new GameplaySubscriberCatalog(copy, variableKeys, variableOccurrencePrefix);
        }
    }
}
