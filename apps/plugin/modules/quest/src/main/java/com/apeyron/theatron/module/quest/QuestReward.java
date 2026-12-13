package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.quest.QuestCompletionDispatcher;

import java.util.Set;

sealed interface QuestReward permits QuestReward.Item, QuestReward.Experience {
    int PAYLOAD_VERSION = 1;
    String key();

    default String serializedPayload() {
        com.google.gson.JsonObject payload = new com.google.gson.JsonObject();
        payload.addProperty("key", key());
        switch (this) {
            case Item item -> {
                payload.addProperty("type", "item");
                payload.addProperty("itemKey", item.itemKey());
                payload.addProperty("amount", item.amount());
            }
            case Experience experience -> {
                payload.addProperty("type", "experience");
                payload.addProperty("mode", experience.mode() == ExperienceMode.POINTS ? "points" : "levels");
                payload.addProperty("amount", experience.amount());
            }
        }
        return payload.toString();
    }

    static QuestReward fromPayload(Integer version, String serialized) {
        if (version == null || version != PAYLOAD_VERSION || serialized == null) {
            throw new IllegalArgumentException("Unsupported or absent Quest Reward payload");
        }
        try {
            com.google.gson.JsonObject payload = com.google.gson.JsonParser.parseString(serialized).getAsJsonObject();
            String key = payload.get("key").getAsString();
            int amount = payload.get("amount").getAsInt();
            return switch (payload.get("type").getAsString()) {
                case "item" -> {
                    String itemKey = payload.get("itemKey").getAsString();
                    if (amount < 1 || amount > 64
                        || !itemKey.matches("[a-z0-9._-]+:[a-z0-9._/-]+")) {
                        throw new IllegalArgumentException("Invalid item payload");
                    }
                    yield new Item(key, itemKey, amount);
                }
                case "experience" -> {
                    ExperienceMode mode = switch (payload.get("mode").getAsString()) {
                        case "points" -> ExperienceMode.POINTS;
                        case "levels" -> ExperienceMode.LEVELS;
                        default -> throw new IllegalArgumentException("Unsupported experience payload mode");
                    };
                    int max = mode == ExperienceMode.POINTS ? 10_000 : 100;
                    if (amount < 1 || amount > max) throw new IllegalArgumentException("Invalid experience payload");
                    yield new Experience(key, mode, amount);
                }
                default -> throw new IllegalArgumentException("Unsupported Quest Reward payload type");
            };
        } catch (RuntimeException error) {
            throw new IllegalArgumentException("Malformed Quest Reward payload", error);
        }
    }

    static QuestReward fromAction(QuestCompletionDispatcher.ActionDescriptor action) {
        if (action.recoveryClass() != QuestCompletionDispatcher.RecoveryClass.DURABLE_AT_MOST_ONCE) {
            throw new IllegalArgumentException("Typed Quest rewards must be durable-at-most-once");
        }
        try {
            com.google.gson.JsonObject config = com.google.gson.JsonParser.parseString(action.serializedConfig()).getAsJsonObject();
            String key = config.get("key").getAsString();
            if (!action.key().equals(key)) throw new IllegalArgumentException("Action key does not match reward key");
            return switch (action.nodeType()) {
                case "action.quest-reward-item" -> {
                    rejectUnknown(config, Set.of("key", "label", "itemKey", "amount"));
                    String itemKey = config.get("itemKey").getAsString();
                    int amount = config.get("amount").getAsInt();
                    if (!itemKey.matches("[a-z0-9._-]+:[a-z0-9._/-]+") || amount < 1 || amount > 64) {
                        throw new IllegalArgumentException("Invalid item reward Action");
                    }
                    yield new Item(key, itemKey, amount);
                }
                case "action.quest-reward-experience" -> {
                    rejectUnknown(config, Set.of("key", "label", "mode", "amount"));
                    ExperienceMode mode = switch (config.get("mode").getAsString()) {
                        case "points" -> ExperienceMode.POINTS;
                        case "levels" -> ExperienceMode.LEVELS;
                        default -> throw new IllegalArgumentException("Unsupported experience reward mode");
                    };
                    int amount = config.get("amount").getAsInt();
                    int max = mode == ExperienceMode.POINTS ? 10_000 : 100;
                    if (amount < 1 || amount > max) throw new IllegalArgumentException("Invalid experience reward Action");
                    yield new Experience(key, mode, amount);
                }
                default -> throw new IllegalArgumentException("Unsupported typed Quest reward Action");
            };
        } catch (RuntimeException error) {
            throw new IllegalArgumentException("Malformed typed Quest reward Action", error);
        }
    }

    private static void rejectUnknown(com.google.gson.JsonObject config, Set<String> allowed) {
        for (String field : config.keySet()) if (!allowed.contains(field)) {
            throw new IllegalArgumentException("Unsupported Quest reward Action field: " + field);
        }
    }

    record Item(String key, String itemKey, int amount) implements QuestReward {}

    record Experience(String key, ExperienceMode mode, int amount) implements QuestReward {}

    enum ExperienceMode { POINTS, LEVELS }
}
