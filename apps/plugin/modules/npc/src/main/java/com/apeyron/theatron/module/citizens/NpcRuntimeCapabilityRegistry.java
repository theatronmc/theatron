package com.apeyron.theatron.module.citizens;

import java.util.*;

/** Runtime truth for what this Citizens adapter can execute today. The TSV is the known catalog. */
final class NpcRuntimeCapabilityRegistry {
    private NpcRuntimeCapabilityRegistry() {}

    private static final Set<String> CORE_PROPERTIES = Set.of(
        "theatron:npc.identity.entity-type", "theatron:npc.identity.name",
        "theatron:npc.identity.owner", "theatron:npc.identity.metadata",
        "theatron:npc.lifecycle.mode", "theatron:npc.lifecycle.ttl",
        "theatron:npc.skin.account", "theatron:npc.skin.signed-texture",
        "theatron:npc.skin.update-source", "theatron:npc.skin.slim",
        "theatron:npc.navigation.wander", "theatron:npc.navigation.waypoints",
        "theatron:npc.navigation.speed",
        "theatron:npc.navigation.minimum-distance", "theatron:npc.navigation.speed-modifier",
        "theatron:npc.navigation.stop-distance", "theatron:npc.navigation.path-range",
        "theatron:npc.navigation.path-distance-margin", "theatron:npc.navigation.pathfinder",
        "theatron:npc.navigation.water", "theatron:npc.navigation.fall-distance",
        "theatron:npc.navigation.stuck-ticks", "theatron:npc.navigation.teleport-margin",
        "theatron:npc.look-close.enabled", "theatron:npc.look-close.range",
        "theatron:npc.look-close.line-of-sight", "theatron:npc.look-close.target-policy",
        "theatron:npc.look-close.random-look", "theatron:npc.look-close.random-yaw-pitch",
        "theatron:npc.look-close.pause-during-navigation", "theatron:npc.look-close.include-npcs",
        "theatron:npc.orientation.body", "theatron:npc.orientation.head-yaw",
        "theatron:npc.orientation.head-pitch", "theatron:npc.orientation.look-target",
        "theatron:npc.animation.entity-pose", "theatron:npc.animation.sneak",
        "theatron:npc.animation.swing-main", "theatron:npc.animation.swing-offhand",
        "theatron:npc.animation.damage", "theatron:npc.animation.critical",
        "theatron:npc.animation.magic-critical", "theatron:npc.animation.eat-use",
        "theatron:npc.animation.sit", "theatron:npc.animation.sleep",
        "theatron:npc.animation.elytra", "theatron:npc.animation.use-main",
        "theatron:npc.animation.use-offhand", "theatron:npc.equipment.armor",
        "theatron:npc.equipment.hands", "theatron:npc.equipment.inventory",
        "theatron:npc.appearance.glow", "theatron:npc.appearance.nameplate",
        "theatron:npc.appearance.hologram", "theatron:npc.appearance.effects",
        "theatron:npc.appearance.sounds", "theatron:npc.appearance.hitbox",
        "theatron:npc.appearance.scale", "theatron:npc.physics.gravity",
        "theatron:npc.physics.collisions", "theatron:npc.physics.health",
        "theatron:npc.physics.vulnerability", "theatron:npc.physics.targetability",
        "theatron:npc.physics.attributes", "theatron:npc.physics.hitbox",
        "theatron:npc.physics.pickup-drop", "theatron:npc.physics.controllable",
        "theatron:npc.physics.environment"
    );

    private static final Set<String> ENTITY_PROPERTIES = Set.of(
        "theatron:npc.entity.allay.dance", "theatron:npc.entity.armadillo.state",
        "theatron:npc.entity.axolotl.variant", "theatron:npc.entity.axolotl.play-dead",
        "theatron:npc.entity.bat.state", "theatron:npc.entity.bee.nectar-stinger-anger",
        "theatron:npc.entity.camel.pose", "theatron:npc.entity.cat-ocelot.variant-sit-collar",
        "theatron:npc.entity.chicken-cow-pig.variants", "theatron:npc.entity.creeper.powered",
        "theatron:npc.entity.ender-dragon.phase", "theatron:npc.entity.fox.states",
        "theatron:npc.entity.frog.variant", "theatron:npc.entity.goat.horns",
        "theatron:npc.entity.llama.properties", "theatron:npc.entity.panda.genes-states",
        "theatron:npc.entity.parrot-rabbit.variants", "theatron:npc.entity.phantom-slime.size",
        "theatron:npc.entity.piglin.dance", "theatron:npc.entity.polar-bear.standing",
        "theatron:npc.entity.pufferfish.puff", "theatron:npc.entity.sheep.color-sheared",
        "theatron:npc.entity.shulker.peek-color", "theatron:npc.entity.sniffer.state",
        "theatron:npc.entity.snow-golem.pumpkin-snow", "theatron:npc.entity.spellcaster.spell",
        "theatron:npc.entity.tropical-fish.pattern", "theatron:npc.entity.vex.charging",
        "theatron:npc.entity.villager.properties", "theatron:npc.entity.wither.defence"
    );

    private static final Set<String> FLOW_ACTIONS = Set.of(
        "theatron:npc.lifecycle.spawn", "theatron:npc.lifecycle.despawn",
        "theatron:npc.lifecycle.destroy", "theatron:npc.lifecycle.respawn",
        "theatron:npc.lifecycle.copy", "theatron:npc.lifecycle.rename",
        "theatron:npc.lifecycle.change-entity", "theatron:npc.navigation.destination.location",
        "theatron:npc.navigation.destination.player", "theatron:npc.navigation.destination.block",
        "theatron:npc.navigation.follow", "theatron:npc.navigation.chase",
        "theatron:npc.navigation.cancel", "theatron:npc.navigation.pause",
        "theatron:npc.navigation.resume", "theatron:npc.navigation.teleport",
        "theatron:npc.interaction.right-click", "theatron:npc.interaction.left-click",
        "theatron:npc.interaction.proximity", "theatron:npc.interaction.command",
        "theatron:npc.interaction.execute-as", "theatron:npc.interaction.permission",
        "theatron:npc.interaction.delay", "theatron:npc.interaction.cooldown",
        "theatron:npc.interaction.max-uses", "theatron:npc.interaction.sequence",
        "theatron:npc.interaction.rotation", "theatron:npc.interaction.placeholders",
        "theatron:npc.interaction.speech", "theatron:npc.interaction.speech-events",
        "theatron:npc.event.right-click", "theatron:npc.event.left-click",
        "theatron:npc.event.damage-received", "theatron:npc.event.death",
        "theatron:npc.event.spawn", "theatron:npc.event.despawn",
        "theatron:npc.event.collision", "theatron:npc.event.combust",
        "theatron:npc.event.damage-dealt", "theatron:npc.event.move",
        "theatron:npc.event.teleport", "theatron:npc.event.push",
        "theatron:npc.event.knockback", "theatron:npc.event.door-open",
        "theatron:npc.event.look-target-changed", "theatron:npc.event.seen-by-player",
        "theatron:npc.event.entity-targets-npc", "theatron:npc.event.create",
        "theatron:npc.event.rename", "theatron:npc.event.select",
        "theatron:npc.event.remove", "theatron:npc.event.trait-add",
        "theatron:npc.event.trait-remove", "theatron:npc.event.navigation-started",
        "theatron:npc.event.navigation-cancelled", "theatron:npc.event.navigation-completed",
        "theatron:npc.event.navigation-replaced", "theatron:npc.event.navigation-stuck",
        "theatron:npc.event.navigation-callback"
    );

    static final Set<String> EXECUTABLE_KEYS;
    static {
        Set<String> keys = new TreeSet<>();
        keys.addAll(CORE_PROPERTIES);
        keys.addAll(ENTITY_PROPERTIES);
        keys.addAll(FLOW_ACTIONS);
        EXECUTABLE_KEYS = Collections.unmodifiableSet(keys);
    }

    static boolean executable(String key) {
        return EXECUTABLE_KEYS.contains(key);
    }

    static String unsupportedReason(String key) {
        if (key.startsWith("theatron:npc.armor-stand.") || key.startsWith("theatron:npc.display.")
            || key.startsWith("theatron:npc.entity.armor-stand.") || key.startsWith("theatron:npc.entity.boat.")
            || key.startsWith("theatron:npc.entity.minecart.") || key.startsWith("theatron:npc.entity.painting.")
            || key.startsWith("theatron:npc.entity.item-frame.") || key.startsWith("theatron:npc.entity.area-effect-cloud.")
            || key.startsWith("theatron:npc.entity.end-crystal.") || key.startsWith("theatron:npc.entity.display.")) {
            return "Oggetto di scena non vivente: preservato nei dati legacy, ma fuori dallo Studio NPC.";
        }
        return "Capability conosciuta e preservata, ma non ancora collegata a un executor runtime verificato.";
    }
}
