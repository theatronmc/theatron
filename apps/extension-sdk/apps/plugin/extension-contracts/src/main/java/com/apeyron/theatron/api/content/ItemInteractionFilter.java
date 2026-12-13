package com.apeyron.theatron.api.content;

import com.google.gson.JsonObject;
import java.util.Set;

/** Immutable root selection, shared by subscribed and explicitly invoked Item programs. */
public record ItemInteractionFilter(String hand, String button, String target) {
    public ItemInteractionFilter {
        if (!Set.of("main", "off", "any").contains(hand)
            || !Set.of("left", "right", "any").contains(button)
            || !Set.of("air", "block", "entity", "any").contains(target))
            throw new IllegalArgumentException("Invalid Item interaction filter");
    }

    public static ItemInteractionFilter fromJson(JsonObject configuration) {
        return new ItemInteractionFilter(selection(configuration, "hand", "main"),
            selection(configuration, "button", "any"), selection(configuration, "target", "any"));
    }

    public boolean matches(ItemEventsContract.Occurrence occurrence) {
        if (occurrence.kind() != ItemEventsContract.Kind.INTERACT) return true;
        boolean matchesHand = switch (hand) {
            case "main" -> occurrence.slot().filter(slot -> slot == ItemEventsContract.Slot.MAIN_HAND).isPresent();
            case "off" -> occurrence.slot().filter(slot -> slot == ItemEventsContract.Slot.OFF_HAND).isPresent();
            default -> true;
        };
        boolean matchesButton = button.equals("any") || occurrence.button().filter(value ->
            value.name().equalsIgnoreCase(button)).isPresent();
        boolean matchesTarget = target.equals("any") || occurrence.target().filter(value -> switch (target) {
            case "air" -> value instanceof ItemEventsContract.Air;
            case "block" -> value instanceof ItemEventsContract.Block;
            case "entity" -> value instanceof ItemEventsContract.Entity;
            default -> false;
        }).isPresent();
        return matchesHand && matchesButton && matchesTarget;
    }

    private static String selection(JsonObject configuration, String key, String fallback) {
        if (!configuration.has(key)) return fallback;
        var value = configuration.get(key);
        if (!value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString())
            throw new IllegalArgumentException("Item " + key + " selection must be a string");
        return value.getAsString();
    }
}
