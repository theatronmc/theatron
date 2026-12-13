package com.apeyron.theatron.api.region;

import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Typed, provider-neutral policy authored for one Region. Absence always means inheritance. */
public record RegionPolicy(
    Map<StateRule, State> states,
    GameMode gameMode,
    Weather weather,
    EntitySet denySpawn,
    PeriodicEffect periodicHealth,
    PeriodicEffect periodicHunger,
    Map<MessageRule, Message> messages,
    Map<StateRule, PermissionRule> permissions
) {
    public RegionPolicy(
        Map<StateRule, State> states,
        GameMode gameMode,
        Weather weather,
        EntitySet denySpawn,
        PeriodicEffect periodicHealth,
        PeriodicEffect periodicHunger,
        Map<MessageRule, Message> messages
    ) {
        this(states, gameMode, weather, denySpawn, periodicHealth, periodicHunger, messages, Map.of());
    }

    public RegionPolicy {
        states = immutableEnumMap(StateRule.class, states);
        gameMode = gameMode == null ? GameMode.INHERIT : gameMode;
        weather = weather == null ? Weather.INHERIT : weather;
        denySpawn = denySpawn == null ? EntitySet.inherited() : denySpawn;
        periodicHealth = periodicHealth == null ? PeriodicEffect.inherited() : periodicHealth;
        periodicHunger = periodicHunger == null ? PeriodicEffect.inherited() : periodicHunger;
        messages = immutableEnumMap(MessageRule.class, messages);
        permissions = immutableEnumMap(StateRule.class, permissions);
    }

    public static RegionPolicy neutral() {
        return new RegionPolicy(Map.of(), GameMode.INHERIT, Weather.INHERIT,
            EntitySet.inherited(), PeriodicEffect.inherited(), PeriodicEffect.inherited(), Map.of());
    }

    public State state(StateRule rule) { return states.getOrDefault(rule, State.INHERIT); }
    public Message message(MessageRule rule) { return messages.getOrDefault(rule, Message.inherited()); }
    public PermissionRule permission(StateRule rule) {
        return permissions.getOrDefault(rule, PermissionRule.inherited());
    }

    private static <K extends Enum<K>, V> Map<K, V> immutableEnumMap(Class<K> type, Map<K, V> source) {
        EnumMap<K, V> copy = new EnumMap<>(type);
        if (source != null) copy.putAll(source);
        return Map.copyOf(copy);
    }

    public enum State { INHERIT, ALLOW, DENY }
    public enum GameMode { INHERIT, SURVIVAL, ADVENTURE, CREATIVE, SPECTATOR }
    public enum Weather { INHERIT, CLEAR, RAIN, THUNDER }
    public enum PeriodicMode { INHERIT, DISABLED, HEAL, DAMAGE, FEED, DRAIN }
    public enum MessageMode { INHERIT, SILENT, CUSTOM }
    public enum PermissionMode { INHERIT, EVERYONE, NOBODY, ROLES }

    public enum StateRule {
        PVP, BUILD, BLOCK_BREAK, BLOCK_PLACE, USE, INTERACT, CHEST_ACCESS,
        ITEM_DROP, ITEM_PICKUP, EXP_DROPS, SLEEP, RIDE, VEHICLE_PLACE, VEHICLE_DESTROY,
        RESPAWN_ANCHORS, FALL_DAMAGE, DAMAGE_ANIMALS, INVINCIBILITY, POTION_SPLASH,
        MOB_SPAWNING, MOB_DAMAGE, TNT, CREEPER_EXPLOSION, GHAST_FIREBALL, OTHER_EXPLOSION,
        WITHER_DAMAGE, ENDERMAN_GRIEF, FIRE_SPREAD, LAVA_FIRE, WATER_FLOW, LAVA_FLOW,
        PISTONS, LIGHTNING, CROP_GROWTH, LEAF_DECAY, ICE_FORM, ICE_MELT, SNOW_FALL,
        SNOW_MELT, ENTRY, EXIT, ENDER_PEARL, CHORUS_TELEPORT, EXIT_VIA_TELEPORT,
        HEALTH_REGEN, HUNGER_DRAIN, SEND_CHAT, RECEIVE_CHAT
    }

    public enum MessageRule {
        DENY_MESSAGE, ENTRY_DENY_MESSAGE, EXIT_DENY_MESSAGE,
        ENTRY_TITLE, ENTRY_SUBTITLE, EXIT_TITLE, EXIT_SUBTITLE
    }

    public record EntitySet(boolean inherits, List<String> entities) {
        public EntitySet { entities = List.copyOf(entities == null ? List.of() : entities); }
        public static EntitySet inherited() { return new EntitySet(true, List.of()); }
        public static EntitySet custom(List<String> entities) { return new EntitySet(false, entities); }
    }

    public record PeriodicEffect(PeriodicMode mode, double amount, int intervalSeconds, double threshold) {
        public PeriodicEffect { mode = mode == null ? PeriodicMode.INHERIT : mode; }
        public static PeriodicEffect inherited() { return new PeriodicEffect(PeriodicMode.INHERIT, 0, 0, 0); }
        public static PeriodicEffect disabled() { return new PeriodicEffect(PeriodicMode.DISABLED, 0, 0, 0); }
    }

    public record Message(MessageMode mode, String text) {
        public Message {
            mode = mode == null ? MessageMode.INHERIT : mode;
            text = mode == MessageMode.CUSTOM && text != null ? text : "";
        }
        public static Message inherited() { return new Message(MessageMode.INHERIT, ""); }
        public static Message silent() { return new Message(MessageMode.SILENT, ""); }
        public static Message custom(String text) { return new Message(MessageMode.CUSTOM, text); }
    }

    public record PermissionRule(PermissionMode mode, Set<String> roleIds) {
        public PermissionRule {
            mode = mode == null ? PermissionMode.INHERIT : mode;
            roleIds = Set.copyOf(roleIds == null ? Set.of() : roleIds);
            if (mode == PermissionMode.ROLES && roleIds.isEmpty()) {
                throw new IllegalArgumentException("a role permission requires at least one role");
            }
        }

        public static PermissionRule inherited() {
            return new PermissionRule(PermissionMode.INHERIT, Set.of());
        }
    }
}
